// Gen2 A / flat tray with four sprung corner lands, compatible with the original flat lug.
// Dimensions in mm. Standalone, including the mating right-hand helical profiles.
// USB-C points toward -Y. Print orientation is set separately for each part.
part="tray"; // [tray,tray-soft,tray-firm,base,lug,axle,knob,knob-relief,tray-release,assembly,exploded,interface]
angle=20;        // [0:1:36]
grip=.35;        // [0.15:0.05:0.50] Free-state interference normal to each diagonal face
seat_play=.35;   // clearance at the fixed rim only
slide_play=.25;  // lug socket clearance per side
hole_d=12.60;    // horizontal bearing hole for 12 mm journal
thread_gap=.36;  // nominal radial clearance
$fn=64;

max_tilt=36;
at_y=-12; axle_z=22; eye_depth=22;
slab=14;       // one 14 mm cheek on each side of the x=0 contact plane
head=4.4; wheel_t=16;
key_r=11.05; key_depth=3.4;
pocket=11.55; pocket_depth=4.0;
deck=3.60; fence=3.60; wall=3.10-seat_play;
y_edge=43+seat_play+wall;
stop_z=eye_depth-deck;
assert(angle>=0 && angle<=max_tilt);
assert(seat_play>=.25 && seat_play<=.50);
assert(grip>=.15 && grip<=.50);
assert(hole_d>=12.35 && hole_d<=13.1);
assert(thread_gap>=.24 && thread_gap<=.54);
assert(key_r<pocket && key_depth<pocket_depth);

module yz(x,n){translate([x,0,0])rotate([90,0,90])linear_extrude(n)children();}
module xhole(x,n,a=0){
 yz(x,n)rotate(a)hull(){
  circle(d=hole_d);
  translate([0,hole_d/2*sqrt(2)-.03])square(.06,center=true);
 }
}
module recess(){
 yz(-slab-.125,pocket_depth+.125)polygon([[pocket,0],[0,pocket],[-pocket,0],[0,-pocket]]);
}

module oct(w,h,b,r){
 x=w/2; y=h/2;
 offset(r=r)offset(delta=-r)polygon([[-x+b,-y],[x-b,-y],[x,-y+b],[x,y-b],[x-b,y],[-x+b,y],[-x,y-b],[-x,-y+b]]);
}
module case_profile(delta){
 // offset of the radiused 72.2 x 86 octagon. The original corner radius is 5.6
 offset(r=5.6+delta,$fn=128)offset(delta=-5.6)
 polygon([[-14.4,-43],[14.4,-43],[36.1,-21.3],[36.1,21.3],[14.4,43],[-14.4,43],[-36.1,21.3],[-36.1,-21.3]]);
}
module base_plan(){
 translate([0,-6])difference(){
  oct(86,92,17,8);
  for(s=[-1,1])translate([s*27.8,0])oct(17.4,58,6.5,5.25);
 }
}
module support_profile(){
 // Both limit surfaces bear directly against the underside of the deck.
 hull(){
  circle(r=14.5);
  translate([-1,-15.8])square([46,4.8],center=true);
  translate([10,stop_z-1])square([6,1]);
  rotate(max_tilt)translate([-16,stop_z-1])square([7,1]);
 }
}

module stationary(){
 // The two flat faces at the top of this bearing are the travel limits.
 translate([0,at_y,axle_z])difference(){
  yz(-slab,slab)support_profile();
  xhole(-slab-.5,slab+1);
  recess();
 }
}
module base(){
 union(){
  linear_extrude(4.6)base_plan();
  stationary();
 }
}

// All four spring beams flex in XY. Slot roots are round through the
// whole thickness. Nothing is printed underneath the flat deck.
travel=6.4;
neck=6.2;
reach=11.8;
ledge=1.6;
stations=[-25.2,1.0];
assert(slide_play>=.18 && slide_play<=.40);
module socket(y,h,c){
 translate([-c,y-travel-c,-deck-.2])
    cube([slab+2*c,neck+travel+2*c,deck+.5]);
 translate([-c,y-travel-c,-deck+h])
    cube([slab+2*c,reach+travel+2*c,deck+1]);
}
// Local u runs along a 45-degree case face toward the long side.
// v is the outward normal. v=0 is the wall of the 72.2 x 86 mm case.
module diagonal(){
 for(sx=[-1,1],sy=[-1,1])
   scale([sx,sy,1])translate([25.25,32.15,0])rotate([0,0,-45])children();
}
beam_inner=.65; beam_start=-10.50; beam_tip=10.55;
slot_inner=-1.30; slot_rad=(beam_inner-slot_inner)/2;
pad_at=6.85; pad_run=2.80;
module flex_slot(){
 // Long relief and open tip leave a 2.45 x 7.20 mm upright cantilever.
 translate([0,0,-deck-.3])linear_extrude(deck+fence+.6)
 union(){
  hull()for(u=[beam_start,10.80])
   translate([u,beam_inner-slot_rad])circle(r=slot_rad,$fn=48);
  translate([beam_tip,-.325])square([1.20,4.65]);
 }
}
module pad(bias){
 // Top loading ramp, 3.4 x 1.4 mm pressure land at z=.8..2.2.
 // Ease the lower edge for a printed elephant foot. Lower ramp <45 degrees.
 // Start inside the beam to keep the blended edge clear of the slot face.
 assert(beam_inner+.08+bias<1.30 && bias>=.15 && bias<=.50);
 hull(){
   translate([pad_at-pad_run,beam_inner+.08,-.50])
      cube([2*pad_run,.24,fence+.46]);
   translate([pad_at-1.70,-bias,.80])cube([3.40,.14,1.40]);
 }
}
module intake_window(){
 // USB-C toward -Y. Clear all four ESP and both SHT40 floor slots
 // on Air050. Keep the original stop, catch and sliding sockets untouched.
 offset(r=1.80)offset(delta=-1.80)
 polygon([[-34,-15.0],[-25,-24.0],[-23.5,-24.0],[-17.9,-18.4],
   [-17.9,15.6],[-16.80,17.1],[-16.80,27.85],[-22.30,27.85],[-34,16.15]]);
}
module rigid_cutouts(h,c) {
 difference(){
  translate([0,0,-deck])linear_extrude(deck+fence)case_profile(seat_play+wall);
  linear_extrude(fence+.4)case_profile(seat_play);
  translate([-16.4,-y_edge-1,0])cube([32.8,7,fence+.4]);
  translate([25,0,-deck-1])linear_extrude(deck+2)oct(11.4,49,5.35,1.8);
  translate([0,0,-deck-1])linear_extrude(deck+2)intake_window();
  for(s=stations)socket(s,h,c);
  translate([-c,29-c-.10,-deck-.3])cube([slab+2*c,6.8+2*c+.10,deck+.6]);
  diagonal()flex_slot();
 }
}
module plate(h=ledge,c=slide_play,bias=grip){
 union(){
  rigid_cutouts(h,c);
  diagonal()pad(bias);
 }
}
// Y and Z cross section in assembly, with z=0 at underside of the deck.
// Two 1.5 mm thick lips tuck under the shoulders. The separate cantilever
// only keeps the shoe from backing out. It is printed in the XY plane.
module hook(){
 polygon([[0,-.3],[neck,-.3],[neck,1.6],[neck+.2,1.8],
          [reach-.5,1.8],[reach,2.3],[reach,3.05],[reach-.25,3.30],
          [.25,3.30],[0,3.05]]);
}
module bracket_outline(){
 union(){
  intersection(){
   hull(){
    translate([at_y,-stop_z])circle(r=14.25,$fn=96);
    translate([-31,-4])square([32,4]);
   }
   translate([-60,-40])square([61,40]);
  }
  // Contact face, solid root, and the two retaining lips.
  polygon([[-32,0],[16,0],[16,-2.6],[14.8,-3.8],[-31,-3.8],[-32,-2.8]]);
  for(y=stations)translate([y,0])hook();
  // A round return at each side of the 1.6 mm leaf reduces root stress.
  difference(){
   translate([.5,-8.2])square([2.05,4.6]);
   translate([2.4,-5.2])circle(r=1.4,$fn=48);
   translate([2.4,-6.6])square([1,2.8]);
  }
  difference(){
   translate([.6,-9.8])square([2.0,1.8]);
   translate([2.6,-9.8])circle(r=1.6,$fn=48);
  }
  translate([1.2,-8.2])square([33,1.6]);
  // Raised pawl and finger grip at the closed end of the tray.
  polygon([[23,-6.6],[26.8,-6.6],[28.8,-4.6],[28.8,-.8],
           [29,-.6],[29,1.82],[29.18,2],[33.2,2],[35.8,-.6],
           [35.8,-5.5],[38.1,-5.5],[38.7,-6.1],[38.7,-7.6],
           [38.1,-8.2],[23,-8.2]]);
 }
}
module lug_profile(){
 difference(){
  bracket_outline();
  translate([at_y,-stop_z])circle(d=hole_d,$fn=96);
 }
}
module lug(){translate([0,0,-deck])yz(0,slab)lug_profile();}
module tray(){plate();lug();}

// A single-start right-hand thread with 4 mm lead and flat roots/crests.
// Each helical flank rises 1.30 mm over 1.375 mm. The run-in and mouth
// are tapered. No subtractive threads, meshes or dependencies are imported.
np=64;
dz=.125;
pitch=4;
thread_start=-4;
tip=15.5; // measured from the nominal inboard face of the handwheel
function prof(s,a)=let(u=abs((s+40-a*pitch/360)%pitch-2))
    4.60+1.30*max(0,min(1,(1.6875-u)/1.375));
function outside(s,a)=min(max(prof(s,a),6-.92*(s-thread_start)),4.12+.95*(tip-s));
function inside(s,a,g)=max(prof(s,a)+g,6.62-.90*min(s,wheel_t-s));
function xyz(r,a,h)=[r*cos(a),r*sin(a),h];
function rv(r,h)=[for(j=[0:np-1])xyz(r,j*360/np,h)];
function keyring(r,h)=[for(j=[0:np-1])let(a=j*360/np)
    xyz(r/(abs(sin(a))+abs(cos(a))),a,h)];
function finger(r,h)=[for(j=[0:np-1])let(a=j*360/np)
    xyz(r-.87*(1+cos(a*8)),a,h)];
// Ring order is upward around the outside, downward around the inside.
function flow(n,looped=false)=[for(k=[0:n-(looped?1:2)],j=[0:np-1])
    let(i=k*np+j,b=k*np+(j+1)%np,t=((k+1)%n)*np+j,v=((k+1)%n)*np+(j+1)%np)
    each (looped && k>=3 ? [[i,t,b],[b,t,v]] : [[i,t,v],[i,v,b]])];
module axle(){
 // The cap, square driving boss, smooth journal and threaded end are integral.
 rings=concat([rv(12.9,0),rv(13.75,.85),rv(13.75,head-.5),rv(13.25,head),
    keyring(key_r,head),keyring(key_r,head+key_depth-.5),
    keyring(key_r-.55,head+key_depth),rv(6.12,head+key_depth),
    rv(6,head+key_depth+.25)],
   [for(k=[0:round((tip-thread_start)/dz)])let(s=thread_start+k*dz)
      [for(j=[0:np-1])let(a=j*360/np)xyz(outside(s,a),a,head+slab*2+s)]]);
 n=len(rings);
 polyhedron(points=[for(r=rings)each r],
    faces=concat(flow(n),[[for(j=[0:np-1])j],[for(j=[n*np-1:-1:(n-1)*np])j]]),convexity=14);
}
module wheel(g=thread_gap){
 rings=concat([finger(14.25,0),finger(15.15,.95),finger(15.15,wheel_t-.95),finger(14.25,wheel_t)],
   [for(k=[round(wheel_t/dz):-1:0])let(s=k*dz)
      [for(j=[0:np-1])let(a=j*360/np)xyz(inside(s,a,g),a,s)]]);
 polyhedron(points=[for(r=rings)each r],faces=flow(len(rings),true),convexity=16);
}
module swing(a){translate([0,at_y,axle_z])rotate([a,0,0])translate([0,-at_y,eye_depth])children();}
module dummy(){linear_extrude(19)case_profile(0);}
module pin_pose(shift=0){
 translate([-slab-head-shift,at_y,axle_z])rotate([90,0,90])children();
}
module knob_pose(shift=0){
 translate([slab+shift,at_y,axle_z])rotate([90,0,90])rotate(shift/pitch*360)children();
}
if(part=="base")base();
if(part=="tray")translate([0,0,deck])plate();
if(part=="tray-soft")translate([0,0,deck])plate(bias=.18);
if(part=="tray-firm")translate([0,0,deck])plate(bias=.50);
if(part=="tray-release")translate([0,0,deck])plate(1.4,.37);
if(part=="lug")linear_extrude(slab)lug_profile();
if(part=="axle")axle();
if(part=="knob")wheel();
if(part=="knob-relief")wheel(.49);
if(part=="interface"){
 color("#44988c")translate([0,0,16])plate();
 color("#476990")translate([0,-travel,0])lug();
}
if(part=="assembly"||part=="exploded"){
 space=part=="exploded"?52:0;
 color("#264a4b")base();
 translate([0,0,space])swing(angle)color("#476990")translate([0,-travel*space/52,0])lug();
 translate([0,0,space])swing(angle)color("#44988c")translate([0,0,.36*space])plate();
 translate([0,0,2*space])swing(angle)color([.15,.17,.18,.6])dummy();
 color("#d99445")pin_pose(space*1.16)axle();
 color("#e5792b")knob_pose(space)wheel();
}
