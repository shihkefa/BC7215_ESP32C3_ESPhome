#include "../components/bc7215a/wechat_protocol.h"
#include <cassert>
using namespace esphome::bc7215a::wechat;
int main() {
 Command cmd;
 for (int op=0;op<256;++op) for(int value=0;value<256;++value) {
   uint8_t p[6]={(uint8_t)op,(uint8_t)value,1,25,3,0};
   for(int n=0;n<=6;n++){
     auto r=parse(p,n,cmd);
     bool ok=(op==0x44 && n==5 && value<=1) || (n==2 &&
        ((op==0x40&&value<=1)||(op==0x41&&value<=4)||(op==0x42&&value>=16&&value<=30)||(op==0x43&&value<=3)));
     assert((r==OK)==ok);
   }
 }
 uint8_t a[]={0x44,1,1,25,3};assert(parse(a,5,cmd)==OK);
 assert(cmd.temp==25&&cmd.mode==1&&cmd.power==1&&cmd.fan==3);
 for(int i=1;i<5;i++){auto t=a[i];a[i]=255;assert(parse(a,5,cmd)==RANGE);a[i]=t;}
 Frame f;f.set_environment(-1.2f,60);auto b=f.bytes;
 assert(b[0]==0xB6&&b[1]==32&&b[7]==244&&b[8]==255&&b[9]==60);
 f.set_environment(NAN,NAN);assert(!b[7]&&b[8]==128&&b[9]==255);
 f.set_environment(26,58);assert(b[7]==4&&b[8]==1&&b[9]==58);
}
