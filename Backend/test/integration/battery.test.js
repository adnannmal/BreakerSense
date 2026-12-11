const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {startHarness}=require("../../test-support/harness");
let h,token,key;const id="battery-controller";
const battery={available:true,estimated:true,method:"voltage_lut_v1",voltage_v:3.8,estimated_percent:55,age_ms:100};
before(async()=>{h=await startHarness({env:{PG_POOL_MAX:"1"}});({token}=await h.registerUser());key=await h.addDevice(token,id);await h.addBreaker(token,id,"battery-channel2",2);});
after(async()=>{if(h)await h.close();});
const packet=(sequence,extra={})=>({controller_id:id,sequence,firmware_version:"pzem-v1-dual-demo-8",channels:[{channel_index:1,sensor_ok:false,reported_output_state:"OFF"},{channel_index:2,sensor_ok:false,reported_output_state:"OFF"}],...extra});
const get=async()=> (await h.request("GET",`/api/controllers/${id}`,{token})).body;
test("old firmware remains compatible and battery is initially unknown",async()=>{
  assert.equal((await get()).battery.status,"not_reported");
  assert.equal((await h.telemetry(key,packet(1))).status,200);
});
test("controller battery works with both PZEMs unavailable and survives migration rerun",async()=>{
  assert.equal((await h.telemetry(key,packet(2,{battery}))).status,200);
  let c=await get();assert.equal(c.battery.estimated_percent,55);assert.equal(c.battery.voltage_v,3.8);assert.equal(c.battery.available,true);
  assert.equal(c.breakers.length,2);assert.ok(c.breakers.every(b=>b.reported_contactor_state==="OFF"));
  assert.equal((await h.q("SELECT COUNT(*)::int AS n FROM readings_log"))[0].n,0);
  await h.runMigrations();assert.equal((await get()).battery.estimated_percent,55);
});
test("duplicates and older packets cannot replace the battery reading",async()=>{
  const time=new Date();const newer=packet(3,{recorded_at:time.toISOString(),battery});
  assert.equal((await h.telemetry(key,newer)).status,200);
  assert.equal((await h.telemetry(key,{...newer,battery:{...battery,estimated_percent:1}})).body.duplicate,true);
  assert.equal((await get()).battery.estimated_percent,55);
  assert.equal((await h.telemetry(key,packet(4,{recorded_at:new Date(time-1000).toISOString(),battery:{...battery,estimated_percent:2}}))).status,200);
  assert.equal((await get()).battery.estimated_percent,55);
});
test("invalid battery payload is rejected atomically",async()=>{
  for(const b of [null,{...battery,voltage_v:5},{...battery,estimated_percent:null},{...battery,age_ms:5000},{...battery,estimated:false},{...battery,available:false}]){
    assert.equal((await h.telemetry(key,packet(10,{battery:b}))).status,400);
  }
  assert.equal((await h.q("SELECT COUNT(*)::int AS n FROM telemetry_receipts WHERE sequence=10"))[0].n,0);
});
test("a channel storage failure rolls back battery and receipt together",async()=>{
  await h.q(`CREATE FUNCTION battery_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected battery transaction failure'; END $$`);
  await h.q(`CREATE TRIGGER battery_test_failure BEFORE UPDATE ON breakers FOR EACH ROW EXECUTE FUNCTION battery_test_fail()`);
  try {
    assert.equal((await h.telemetry(key,packet(9,{battery:{...battery,estimated_percent:3}}))).status,500);
    assert.equal((await get()).battery.estimated_percent,55);
    assert.equal((await h.q("SELECT COUNT(*)::int AS n FROM telemetry_receipts WHERE sequence=9"))[0].n,0);
  } finally { await h.q("DROP TRIGGER battery_test_failure ON breakers");await h.q("DROP FUNCTION battery_test_fail()"); }
});
test("unavailable and stale readings clear displayed values; API remains owner-scoped",async()=>{
  assert.equal((await h.telemetry(key,packet(11,{battery:{available:false,estimated:true,method:"voltage_lut_v1"}}))).status,200);
  assert.equal((await get()).battery.estimated_percent,null);
  assert.equal((await get()).battery.status,"unavailable");
  await h.telemetry(key,packet(12,{battery}));
  await h.q("UPDATE controller_battery SET observed_at=NOW()-INTERVAL '31 seconds'");
  const b=(await get()).battery;assert.equal(b.status,"stale");assert.equal(b.voltage_v,null);assert.equal(b.available,false);
  const other=await h.registerUser();assert.equal((await h.request("GET",`/api/controllers/${id}`,{token:other.token})).status,404);
});
