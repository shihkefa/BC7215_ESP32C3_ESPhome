#pragma once
#include "wechat_protocol.h"
#include <cstdio>
#include <cstring>

namespace esphome::bc7215a::wechat {
// Read and notify always refer to a single main-loop snapshot. Do not query
// ESPHome, Matter or the IR chip on the NimBLE host task.
struct AppView {
  uint32_t source{};
  uint16_t count{};
  uint8_t match{},total{},mijia{},matter{};
  int8_t rssi{};
  char ssid[65]{},ip[16]{},code[22]{};
  // Limit the escaped value to 64 bytes. Never emit an invalid UTF-8 string.
  void set_name(const char *name) {
    ssid[0]=0;
    if (!name) return;
    unsigned j=0, left=0;
    uint32_t rune=0,minimum=0;
    for (unsigned i=0;i<32 && name[i];++i) {
      const auto c=uint8_t(name[i]);
      if (left) {
        if ((c&0xC0)!=0x80) {ssid[0]=0;return;}
        rune=(rune<<6)|(c&63);
        if (!--left && (rune<minimum || rune>0x10ffff || (rune>=0xd800 && rune<=0xdfff))) {ssid[0]=0;return;}
      } else if (c>=0xC2 && c<=0xDF) {left=1;rune=c&31;minimum=128;}
      else if (c>=0xE0 && c<=0xEF) {left=2;rune=c&15;minimum=2048;}
      else if (c>=0xF0 && c<=0xF4) {left=3;rune=c&7;minimum=65536;}
      else if (c<32 || c>126) {ssid[0]=0;return;}
      if (c=='"' || c=='\\') ssid[j++]='\\';
      ssid[j++]=char(c);
    }
    ssid[left?0:j]=0;
  }
  const char *mijia_text() const {
    static constexpr const char *states[]={"未上报","配网超时","待配网","配网中","已配网","网络异常","正在重连","更新中"};
    return states[mijia<8?mijia:0];
  }
  const char *matter_text() const {
    if (matter&2) return "配对窗口已开放";
    if (matter&4) return "已加入家庭";
    return (matter&1)?"等待配对":"等待网络或服务";
  }
  // Compact metadata notifications use the existing app's JSON refresh path.
  // A full long read always includes the basic state and all diagnostic fields.
  int format(char *out,size_t cap,const char *addr,const Frame &f,bool full) const {
    const auto *b=f.bytes;
    char which[10]{};
    if (match && total) std::snprintf(which,sizeof which,"%u / %u",unsigned(match),unsigned(total));
    else if (match) std::snprintf(which,sizeof which,"%u",unsigned(match));
    const char *status=(b[6]&16)?"配对中":(b[6]&8)?"学码中":b[10]==5?"通信异常":
                       (b[6]&1)?"已配对":"未配对";
    char signal[6]="null";
    if (b[6]&WIFI_CONNECTED) std::snprintf(signal,sizeof signal,"%d",int(rssi));
    int used=std::snprintf(out,cap,"{\"fw\":\"2.2.20\",\"mac\":\"%s\",\"type\":32,\"model\":\"BC7215-C3\",",addr);
    if (used<0 || size_t(used)>=cap) return -1;
    if (full) {
      const int k=std::snprintf(out+used,cap-used,
          "\"p\":%u,\"mode\":%u,\"temp\":%u,\"fan\":%u,\"flags\":%u,\"t10\":%d,\"rh\":%u,\"err\":%u,\"seq\":%u,\"op\":%u,\"rc\":%u,",
          b[2],b[3],b[4],b[5],b[6],int(int16_t(b[7]|(b[8]<<8))),b[9],b[10],b[11],b[12],b[13]);
      if (k<0 || size_t(k)>=cap-used) return -1;
      used+=k;
    }
    const int k=std::snprintf(out+used,cap-used,
        "\"match\":\"%s\",\"src\":%lu,\"lcnt\":%u,\"mijia\":\"%s\",\"m_stat\":\"%s\",\"m_code\":\"%s\"",
        which,(unsigned long)source,unsigned(count),mijia_text(),matter_text(),code);
    if (k<0 || size_t(k)>=cap-used) return -1;
    used+=k;
    const int end=std::snprintf(out+used,cap-used,",\"ssid\":\"%s\",\"ip\":\"%s\",\"rssi\":%s,\"status\":\"%s\"}",
                               ssid,ip,signal,status);
    if (end>=0 && size_t(end)<cap-used) return used+end;
    if (full || size_t(used)+2>cap) return -1;
    // A notification replaces all client metadata. Preserve the live network
    // fields or defer to the next complete read instead of clearing them.
    if (b[6]&WIFI_CONNECTED) {
      const int net=std::snprintf(out+used,cap-used,",\"ssid\":\"%s\",\"ip\":\"%s\",\"rssi\":%s}",ssid,ip,signal);
      return net>=0 && size_t(net)<cap-used ? used+net : -1;
    }
    out[used]='}';out[used+1]=0;
    return used+1;
  }
};
}  // namespace esphome::bc7215a::wechat
