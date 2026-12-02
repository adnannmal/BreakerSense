// Owned exclusively by the network task. Never called by the control loop.
// Old secrets.h files remain valid; backup credentials are optional macros.
#ifndef WIFI_BACKUP_SSID
#define WIFI_BACKUP_SSID ""
#endif
#ifndef WIFI_BACKUP_PASSWORD
#define WIFI_BACKUP_PASSWORD ""
#endif
wifi_fallback::Selector wifiSelector;
bool wifiWasOnline=false;
const char *wifiNetworkLabel(wifi_fallback::Network network) {
    return network==wifi_fallback::Network::Hotspot ? "HOTSPOT":"HOME";
}
void requestWiFiConnection(wifi_fallback::Network network) {
    Serial.printf("[WiFi] Trying %s; window_ms=20000\n",wifiNetworkLabel(network));
    // End an outstanding association before replacing its station configuration.
    // These driver requests do not wait for an AP, DHCP or Internet response.
    WiFi.disconnect(false,false);
    if(network==wifi_fallback::Network::Hotspot)WiFi.begin(WIFI_BACKUP_SSID,WIFI_BACKUP_PASSWORD);
    else WiFi.begin(WIFI_SSID,WIFI_PASSWORD);
}
void startWiFi() {
    WiFi.persistent(false);WiFi.mode(WIFI_STA);
    // A single owner schedules all attempts; the Arduino reconnect callback
    // must not race a deliberate home/hotspot configuration change.
    WiFi.setAutoReconnect(false);
    const bool backup=WIFI_BACKUP_SSID[0]!='\0';
    Serial.printf("[WiFi] Home-first fallback; hotspot=%s\n",backup ? "CONFIGURED":"DISABLED");
    requestWiFiConnection(wifiSelector.begin(millis(),backup));
    configTime(0,0,"time.cloudflare.com","pool.ntp.org","time.google.com");
}
void maintainWiFi() {
    const bool connected=WiFi.status()==WL_CONNECTED;
    if(connected && !wifiWasOnline)
        Serial.printf("[WiFi] Connected via %s\n",wifiNetworkLabel(wifiSelector.current()));
    if(!connected && wifiWasOnline)
        Serial.println("[WiFi] Link lost; restarting home-first attempts.");
    wifiWasOnline=connected;
    const auto request=wifiSelector.update(millis(),connected);
    if(request!=wifi_fallback::Network::None)requestWiFiConnection(request);
}
