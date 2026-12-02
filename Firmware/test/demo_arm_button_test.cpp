#include "demo_arm_button.h"
#include "oled_pages.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
unsigned checks=0;
#define CHECK(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);std::exit(1);}}while(0)
using demo_arm_button::Action;
using demo_arm_button::Button;
void released(Button &b,uint32_t at=0){CHECK(b.update(at,false,true)==Action::None);CHECK(b.update(at+50,false,true)==Action::None);}
int main(){
    {Button b;released(b);CHECK(b.update(100,true,true)==Action::None);CHECK(b.update(150,true,true)==Action::Disarm);
     CHECK(b.update(3000,true,true)==Action::None);CHECK(b.update(3100,false,true)==Action::None);
     CHECK(b.update(3150,false,true)==Action::Arm);CHECK(b.update(4000,false,true)==Action::None);}
    {Button b;released(b);b.update(100,true,true);CHECK(b.update(150,true,true)==Action::Disarm);
     b.update(500,false,true);CHECK(b.update(550,false,true)==Action::None);}
    {Button b;CHECK(b.update(0,true,true)==Action::None);CHECK(b.update(4000,true,true)==Action::None);
     CHECK(b.update(4050,false,true)==Action::None);CHECK(b.update(4100,false,true)==Action::None);}
    {Button b;released(b);b.update(100,true,false);CHECK(b.update(150,true,false)==Action::Disarm);
     b.update(4000,false,true);CHECK(b.update(4050,false,true)==Action::None);}
    {Button b;released(b);CHECK(b.update(100,true,true)==Action::None);CHECK(b.update(120,false,true)==Action::None);
     CHECK(b.update(130,true,true)==Action::None);CHECK(b.update(140,false,true)==Action::None);
     CHECK(b.update(200,false,true)==Action::None);}
    {Button b;released(b,0xffffff00U);b.update(0xffffff64U,true,true);CHECK(b.update(0xffffff96U,true,true)==Action::Disarm);
     b.update(0x00000b1cU,false,true);CHECK(b.update(0x00000b4eU,false,true)==Action::Arm);}
    {oled_pages::Status s;s.at=1000;s.demoMode=true;
     auto p=oled_pages::render(2,s,1000);CHECK(std::strstr(p.lines[6],"DISARMED")!=nullptr);
     s.demoArmed=true;s.demoRemainingSeconds=299;p=oled_pages::render(2,s,1000);CHECK(std::strstr(p.lines[6],"ARMED 299s")!=nullptr);
     CHECK(std::strlen(p.lines[6])<=21);s.demoMode=false;p=oled_pages::render(2,s,1000);CHECK(std::strstr(p.lines[6],"API errors")!=nullptr);}
    std::printf("PASS: %u button debounce, hold/release, cold-start, one-shot, disarm-only, rollover and OLED checks.\n",checks);
}
