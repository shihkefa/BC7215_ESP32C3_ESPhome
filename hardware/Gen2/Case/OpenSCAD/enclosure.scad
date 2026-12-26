// Gen2 AirLED: U6 supply on the LED-side wall. The diagonal runner stays on the cold side of the dam.
// BC7215 Gen2 / Mijia 12G. Flat top and underside. 26 x 10.7 x 0.95 mm filters, close USB-C. Units mm. X goes right, +Y points to the front.
// board-data.scad describes the Gen2 PCB, using its rear-left corner as origin.
include <board-data.scad>
part="layout"; // base, lid, usb-insert, layout, assembly, exploded, cutaway, hardware
$fn=48;
floor_t=2.0;
wall_t=2.0;
board_bottom=6.0;
board_t=1.6;
board_top=board_bottom+board_t;
seam=16.6;
overall_z=19.0;
btn_idle=0.30;
sw1_relief=.20;
btn_travel=0.75;
filter_w=26;
filter_h=10.7;
window_w=25;
window_h=9.7;
filter_z=4.60;
glass_top=filter_z+filter_h+.30;
assert(seam>glass_top+.8);
usb_clearance=.40; // to plane of connector mouth
usb_lip=.40;       // small opening against the print bed
usb_axis=board_top+usb_h;
insert_bottom=2.40;
insert_height=2*(usb_axis-insert_bottom);
insert_fit=.20;
assert(seam-insert_bottom-insert_height>=.25);
// The insert stays against the same outside datum in all three variants.
// Values here describe the physical filter and the light local interference.
filter_thickness=0.95;
grip_interference=0.02; // only at the four small contact areas per filter
fit_delta=0.00; // +0.05 or +0.10 for printers that shrink narrow slots
function grip_gap(delta)=filter_thickness-grip_interference+delta;
assert(grip_gap(fit_delta)>.84 && grip_gap(fit_delta)<1.18);
filter_sides=0.25;
filter_depth_slack=0.08+fit_delta;  // relief away from the grip areas
filter_front=0.75;
filter_back=filter_front+filter_thickness+filter_depth_slack;
window_z=(filter_z+glass_top)/2;
opt_bottom=window_z-window_h/2;
opt_top=window_z+window_h/2;
support_d=2.85;  // fixed to the original M2 Direct cover and supports
assert(window_w+2*filter_sides<filter_w && opt_bottom>filter_z+.3);
baffle=false;       // one thin recessed internal separator behind each common mouth
// Clearance is measured from the component tops, not the board.
sensor_skirt_gap=0;   // outer guard ends on the board around the package
sensor_h=.50;         // U6 package, no cap
sensor_gap=.50;       // outlet lip to sensor top (Z)
esp_gap=.50;          // lower rim to metal lid (Z)
sensor_top=board_top+sensor_h;
sensor_lip=sensor_top+sensor_gap;
wall_fit=.25;         // running fit of air mouths to vertical wall
wall_gap=0;             // neutral contact on nominal PCB. No interference.
wall_t_air=1.44;
vent_xy=sensor_xy;
pillar_d=5.0;
// Nominal M2 plastic thread-forming screw, 4 mm head, flat bearing face.
pilot_d=1.75;   // print the test pair first; change for the actual screws
clear_d=2.35;
head_d=4.40;
head_depth=2.30;
assert(pilot_d<2 && clear_d>2 && head_d>4 && head_depth+14 < overall_z-1.5);
assert(pillar_d>head_d);

// Octagon around the PCB: retain the four original infrared facet planes.
// Narrow A. Keep the four 45-degree planes and the USB datum stationary.
// Straight length measured between the tangent points, millimetres.
x0=-8.60; x1=63.60; y0=-10.50; y1=75.50;
side_x=x0+wall_t+wall_fit;
cham=21.70; front_cham=cham; corner_r=5.60;
flat_width=sqrt(2)*cham-2*corner_r*tan(22.5);
window_shift=4.90;
flat_offset=((y1-y0)-(x1-x0))/sqrt(8);
min_border=(flat_width-window_w)/2-abs(flat_offset-window_shift);
assert(min_border>=0.49);
assert((x1-x0)-2*cham-2*corner_r*tan(22.5)>22+2*insert_fit);
outer_points=[[x0+cham,y0],[x1-cham,y0],[x1,y0+cham],[x1,y1-front_cham],
              [x1-front_cham,y1],[x0+front_cham,y1],[x0,y1-front_cham],[x0,y0+cham]];
module outline(inset=0) {
    offset(r=corner_r-inset,$fn=128) offset(delta=-corner_r) polygon(outer_points);
}
module sheet(z0,z1,inset=0) {
    translate([0,0,z0]) linear_extrude(height=z1-z0) outline(inset);
}
module tray() {
    difference() {
        sheet(0,seam);
        sheet(floor_t,seam+.3,wall_t);
    }
}
module cap() {
    // The complete rim is vertical. Preserve the IR facets in plan and the Z stack.
    sheet(seam,overall_z);
}
function len2(v)=sqrt(v[0]*v[0]+v[1]*v[1]);
function unit(v)=v/len2(v);
function vdot(a,b)=a[0]*b[0]+a[1]*b[1];
// Each corner is described by its outward vector and its two optical anchors.
// Project both actual optical axes to a common exterior facet; shift the windows toward
// the off-centre receivers, staying inside the radiused transitions.
function facet_mid(n)=[n[0]<0?-1.20:56.20,n[1]<0?3.80:61.20];
function tangent(n)=[n[1],-n[0]];
function mid_offset(c)=vdot((c[1]+c[2])/2-facet_mid(c[0]),tangent(c[0]));
function win_offset(c)=(c[0][0]*c[0][1]>0 ? -1 : 1)*window_shift;
function aperture(c)=facet_mid(c[0])+tangent(c[0])*win_offset(c);
module facet(c) {
    n=c[0]; a=aperture(c);
    translate([a[0],a[1],0]) rotate([0,0,atan2(n[1],n[0])-90]) children();
}
slot_w=filter_w+2*filter_sides;
// Section in depth and height. The chamfer at the top leads into two
// shallow pressure pads on the inner wall at each end, not across the optic.
// A continuous relief under the window prevents wedging the entire lower edge.
function gap_curve(delta)=let(g=grip_gap(delta),r=g+.10)
  [[r,0],[r,1.00],[g,1.55],[g,3.05],[r,3.60],
   [r,7.15],[g,7.70],[g,9.20],[r,9.75],[r,11.05],[1.33,12.00],[1.33,12.35]];
module lens_channel(delta=fit_delta) {
    // local X = tangential position, -Y = depth towards PCB, Z = up
    multmatrix([[0,0,1,-slot_w/2],[-1,0,0,-filter_front],[0,1,0,filter_z],[0,0,0,1]])
       linear_extrude(height=slot_w,convexity=6)
         polygon(concat([[0,0]],gap_curve(delta),[[0,12.35]]));
}
module cut_local(throat_d,delta) {
    translate([-window_w/2,-throat_d,opt_bottom])
        cube([window_w,throat_d+1,seam+.3-opt_bottom]);
    lens_channel(delta);
}
module opt_cut(c) {
    facet(c) cut_local(c[0][1]<0 ? 5.8 : support_d+.60,fit_delta);
}
module filter_rails(c) {
    facet(c) translate([-slot_w/2-.68,-support_d,filter_z-.88])
        cube([slot_w+1.36,support_d-1.80,seam-filter_z+.88]);
}
module lid_retainer(c) {
    // Two downward lips close the window. A crossbar catches the top of the glass.
    width=window_w-.50;
    facet(c) translate([-width/2,0,0]) {
        translate([0,-support_d,glass_top]) cube([width,support_d-.05,seam+.12-glass_top]);
        for(y=[-support_d,-filter_front+.03])
            translate([0,y,opt_top]) cube([width,.67,glass_top+.08-opt_top]);
    }
}
module filter_glass(extra_height=0) {
    for(c=corners) facet(c) translate([-filter_w/2,-filter_front-filter_thickness,filter_z])
        cube([filter_w,filter_thickness,filter_h+extra_height]);
}
// The test envelope stops 0.01 mm short of the nominal holding surfaces.
module filter_installation_path(){
    for(c=corners) facet(c) translate([-slot_w/2+.01,-filter_front-grip_gap(fit_delta)+.01,filter_z+.01])
      cube([slot_w-.02,grip_gap(fit_delta)-.02,2*seam]);
}
module glass_limits() {
    for(c=corners) facet(c)
        translate([-slot_w/2+.001,-filter_front-filter_thickness+.001,filter_z+.001])
            cube([slot_w-.002,filter_thickness-.002,glass_top-filter_z-.002]);
}
module opt_baffle(c) {
    // Optional anti-reflection lid only. Offset 0.30 mm towards the smaller lens.
    sign_tx=vdot(c[1]-c[2],tangent(c[0]))>0?1:-1;
    facet(c) translate([mid_offset(c)-win_offset(c)+.30*sign_tx,0,0]) {
        translate([-.45,-2.10-1.33,board_top+.4]) cube([.90,1.17,seam-board_top-.28]);
    }
}
module board_foot(p) {
    translate([p[0],p[1],0]) {
        translate([0,0,floor_t-.1]) cylinder(d1=pillar_d+1.6,d2=4.6,h=4.2-floor_t+.1);
        translate([0,0,4.18]) cylinder(d=4.6,h=board_bottom-4.18);
    }
}
module foot_cut(p) {
    translate([p[0],p[1],-0.1]) cylinder(d=head_d,h=head_depth+.1);
    translate([p[0],p[1],head_depth-.03]) cylinder(d=clear_d,h=board_bottom-head_depth+.14);
}
module lid_clamp(p) {
    // PCB is captured at its four mounting lands. Screw ends stay in the cap.
    translate([p[0],p[1],board_top+0.12])
        cylinder(d1=pillar_d,d2=pillar_d+0.3,h=seam-board_top);
}
module lid_hole(p) {
    translate([p[0],p[1],board_top]) cylinder(d=pilot_d,h=overall_z-1.5-board_top);
    translate([p[0],p[1],board_top]) cylinder(d1=2.25,d2=pilot_d,h=0.5);
}
// A flush, replaceable cassette slides in vertically. Both wings have
// a 45 degree underside when printed small opening down. No glue required.
insert_d=usb_xy[1]-usb_clearance-y0;
assert(insert_d>5.0);
module slide_shape(){
    polygon([[-11,0],[11,0],[11,1.30],[12.5,1.30],[12.5,2.80],
             [11,4.30],[11,insert_d],[-11,insert_d],[-11,4.30],
             [-12.5,2.80],[-12.5,1.30],[-11,1.30]]);
}
module rail_stock(){
    intersection(){sheet(floor_t-.10,seam);translate([usb_xy[0]-14,y0-.01,floor_t-.11]) cube([28,insert_d-.49,seam-floor_t+.12]);}
}
module rail_cut(){
    translate([usb_xy[0],y0,insert_bottom]) linear_extrude(height=seam-insert_bottom+.25)
        offset(delta=insert_fit) slide_shape();
}
module rim_profile(w,h,k,dep,thickness=.02){
    x=w/2; z=h/2;
    translate([usb_xy[0],y0+dep,usb_axis]) rotate([90,0,0])
        linear_extrude(height=thickness) polygon([[-x+k,-z],[x-k,-z],[x,-z+k],[x,z-k],
                      [x-k,z],[-x+k,z],[-x,z-k],[-x,-z+k]]);
}
// Slip-in USB-C insert. The case cutter above is shared with both previous
// bottom trays, so the existing shell does not need to be modified.
// grip 1 = less snug, 2 = standard push fit, 3 = extra snug.
// Only short lands bear on each rail. All dimensions are in mm.
usb_grade=2;
function rail_pad(g)=[.14,.22,.26][g-1];
function lift_stop(g)=[.22,.30,.30][g-1];
function seat_plane(g)=g==1 ? 1.20 : 1.10;
function pad_flat(g)=12.50+rail_pad(g);
assert(usb_grade>=1 && usb_grade<=3 && floor(usb_grade)==usb_grade);
assert(insert_fit==.20 && abs(insert_d-10.1)<.001);
assert(insert_bottom+insert_height+lift_stop(usb_grade)<seam);
module grip_profile(forward,amount,shoulder) {
    // The aft station constrains lateral rocking while leaving the connector end clear.
    if (forward) {
        outer=12.5+amount;
        diagonal=15.30+sqrt(2)*amount;
        polygon([[10.80,shoulder],[outer,shoulder],
                 [outer,diagonal-outer],[10.80,diagonal-10.80]]);
    } else {
        polygon([[10.80,6.05],[11+amount,6.52],
                 [11+amount,7.96],[10.80,8.43]]);
    }
}
module rail_land(forward,zc,g) {
    // Both ends are ramped in the insertion direction.
    hull() {
        translate([0,0,zc-1.36]) linear_extrude(height=2.72)
            grip_profile(forward,0,1.30);
        translate([0,0,zc-.62]) linear_extrude(height=1.24)
            grip_profile(forward,rail_pad(g),seat_plane(g));
    }
}
module roof_contacts(g){
    // The extra height is above the USB centreline; leave the bottom datum alone.
    for (x=[-8.2,8.2]) translate([x-1.3,0,insert_height])
        multmatrix([[0,0,1,0],[1,0,0,0],[0,1,0,0],[0,0,0,1]])
            linear_extrude(height=2.6) polygon([
              [3.3,.04],[3.8,lift_stop(g)],[6.3,lift_stop(g)],[6.8,.04]]);
}
module insert_raw(extra=0,g=usb_grade){
    translate([usb_xy[0],y0,insert_bottom]) difference(){
        union(){
            linear_extrude(height=insert_height+lift_stop(g)-.10+extra) slide_shape();
            for(side=[-1,1]) scale([side,1,1])
                for(cz=[3.0,insert_height-3.0])
                    for(forward=[false,true]) rail_land(forward,cz,g);
            roof_contacts(g);
        }
        // The one/two/three shallow marks are hidden by the lid in use.
        // They also distinguish the top from the lower datum at assembly.
        if(extra==0)for(k=[0:g-1])
            translate([(k-(g-1)/2)*2.5,5,insert_height+lift_stop(g)-.68])
                cylinder(d=1.42,h=.8,$fn=24);
    }
}
module usb_insert(wide=false,g=usb_grade){
    difference(){
        insert_raw(0,g);
        rim_profile(10.2,4.8,1.0,insert_d+.20,insert_d+1);
        hull(){
            rim_profile(19.2,10.8,1.65,-.04);
            rim_profile(17.6,9.6,1.5,insert_d+(wide?.12:-usb_lip));
        }
    }
}

module insert_drop(){insert_raw(20);}
module plug_gauge(){
    rim_profile(8.94,3.46,.45,usb_xy[1]-y0,14);
    rim_profile(16,8,1.4,usb_xy[1]-y0-.85,14);
}
module print_insert(wide=false,g=usb_grade){
    translate([pad_flat(g)-usb_xy[0],-insert_bottom,usb_xy[1]-usb_clearance])
        rotate([-90,0,0]) usb_insert(wide,g);
}
module pcb_drop(){
    translate([0,0,board_bottom]) linear_extrude(height=25) difference(){
        polygon(board_outline);
        for(p=holes) translate(p) circle(d=2.7);
        for(s=board_slots) polygon(s);
    }
}

// Top buttons. Exterior surfaces share the lid's print plane; independent
// U slots leave a flexible root. An internal nose drives the relevant switch.
key_w=7.0; key_half=key_w/2; key_tip=-2.7; key_root=8.5;
key_slot=0.72; key_t=1.15;
module key_at(k) { translate([k[0],k[1],0]) children(); }
module key_window(k) {
    key_at(k) translate([-key_half-key_slot,key_tip-key_slot,seam-0.2])
        cube([key_w+2*key_slot,key_root-key_tip+key_slot,overall_z-seam+0.4]);
}
module key_leaf(k) {
    key_at(k) {
        translate([-key_half,key_tip,overall_z-key_t])
            cube([key_w,key_root-key_tip+0.3,key_t]);
        shift=k==keys[0] ? sw1_relief : 0;
        stem_z=board_top+switch_h+btn_idle+shift;
        translate([0,0,stem_z]) cylinder(d1=2.0,d2=2.7,h=overall_z-key_t-stem_z+0.03);
        // A stop on either side catches the leaf edges after the intended stroke.
        for (s=[-1,1]) scale([s,1,1]) {
            translate([key_half+key_slot,-1.25,seam-0.95])
                cube([1.2,2.5,1.05]);
            translate([key_half-0.65,-1.25,seam-0.95])
                cube([key_slot+0.65+0.3,2.5,overall_z-key_t-btn_travel-shift-(seam-0.95)]);
        }
    }
}
module key_marks(k,count) {
    // An engraved bar for IR and two for HOME can be felt with a fingertip.
    key_at(k) for(i=[0:(count-1)])
        translate([-2,1.5+i*2,overall_z-0.38]) cube([4,0.8,0.8]);

}

module block(xa,xb,ya,yb,za,zb){
    assert(xb>xa && yb>ya && zb>za);
    translate([xa,ya,za]) cube([xb-xa,yb-ya,zb-za]);
}
module slot_round(a,b,d,h){
    hull() for(p=[a,b]) translate(p) cylinder(d=d,h=h,$fn=28);
}
// Left wall. Four lower vents and four matching floor slots feed the radio.
// The previous U6 inlet pair on the ESP wall is closed.
module side_vent(y,lo,hi,d=1.50) {
    translate([x0-.2,0,0]) rotate([0,90,0])
        slot_round([-lo-d/2,y],[-hi+d/2,y],d,wall_t+.4);
}
esp_intakes=[19.58,21.80,24.02,26.24];
// Side slot on the straight front face between the IR rail and the keyed partition.
intake_x=16.52;
intake_w=2.00;
intake_z0=11.65; intake_z1=15.95;
assert(intake_x-intake_w/2>x0+front_cham+corner_r*tan(22.5));
assert(intake_x+intake_w/2<18.42-.85 && seam-intake_z1>=.6);
module front_slot(){
    translate([0,y1+.20,0]) rotate([90,0,0])
        slot_round([intake_x,intake_z0+intake_w/2],[intake_x,intake_z1-intake_w/2],intake_w,wall_t+.50);
}
module case_air_cuts(){
    for(y=esp_intakes) {
        side_vent(y,4.2,13.8);
        translate([0,0,-.1]) slot_round([-4.60,y],[-.65,y],1.5,floor_t+.2);
    }
    front_slot();
    // Local ambient pocket below U6. No connection to the ESP manifold.
    sensor_local()for(x=[-1.04,1.04])translate([0,0,-.1])
        slot_round([x,-1.34],[x,1.34],1.32,floor_t+.20);
}
// The supply lands on the +Y half of the sensing pocket. The original
// -Y drop now exhausts vertically. Both remain isolated down to sensor_lip.
module sensor_local(){translate([vent_xy[0],vent_xy[1],0]) children();}
// [X,Y,internal floor,radius]. The high run keeps U2 and D3 clear.
// The narrow mouth stops 0.25 mm short of the inner face for vertical assembly.
supply_path=[
    [vent_xy[0],vent_xy[1]+1.56,14.90,1.31],
    [vent_xy[0],60.26,14.90,1.49],
    [14.84,67.33,14.90,1.49],
    [16.15,68.74,14.90,1.30],
    [intake_x,70.16,13.38,1.04],
    [intake_x,72.38,11.25,1.04],
    [intake_x,73.42,11.25,1.04]
];
module intake_run(extra=0){
    module node(p){
        translate([p[0],p[1],p[2]-extra])
            cylinder(r=p[3]+extra,h=seam+.14-p[2]+extra,$fn=36);
    }
    intersection(){
        union()for(i=[0:len(supply_path)-2]) hull(){ node(supply_path[i]);node(supply_path[i+1]); }
        block(4,18.48,55.60,y1-wall_t-(extra>0?wall_fit:.03),9.9,seam+.30);
    }
}
// Rounded U6 guard clears the D3 LED and C4. Its outer rim references the
// PCB. Only the air passages join under the central 0.9 mm separator.
module sensor_foot(r,back){
    hull(){
        circle(r=r,$fn=48);
        translate([-r,back])square([r*2,.05]);
    }
}
module vent_skirt(){
    intake_run(.88);
    sensor_local(){
        zbase=board_top+sensor_skirt_gap;
        translate([0,0,zbase])linear_extrude(height=10.60-zbase) sensor_foot(1.68,-2.80);
        hull(){
            translate([0,0,10.56])linear_extrude(height=.04) sensor_foot(1.68,-2.80);
            block(-2.43,2.43,-4.38,3.18,12.38,12.42);
        }
        block(-2.43,2.43,-4.38,3.18,12.38,seam+.12);
    }
}
module sensor_void(){
    intake_run();
    sensor_local(){
        // The end of the divider is the lowest point of the exhaust duct.
        translate([0,0,board_top-.04])linear_extrude(height=sensor_lip-board_top+.04)
            sensor_foot(1.18,-2.13);
        block(-1.155,1.155,-2.13,-1.10,sensor_lip-.12,10.63);
        hull(){
            block(-1.155,1.155,-2.13,-1.10,10.59,10.63);
            block(-1.52,1.52,-3.45,-1.10,12.36,12.40);
        }
        // New exhaust riser. Join the lower throat directly to both lid slots.
        block(-1.52,1.52,-3.45,-1.10,12.36,seam+.1);
        // Clear central sensor port. The fresh-air runner turns above D3.
        translate([0,0,sensor_lip-.06])linear_extrude(height=10.63-sensor_lip+.06)
          intersection(){circle(r=1.155);translate([-2,-.20])square([4,2]);}
        hull(){
            translate([0,0,10.59])linear_extrude(height=.04)
              intersection(){circle(r=1.155);translate([-2,-.20])square([4,2]);}
            block(-1.47,1.47,-.20,2.23,12.36,12.40);
        }
        block(-1.47,1.47,-.20,2.23,12.36,seam+.1);
    }
}
module vent_cut(){
    sensor_void();
    sensor_local()for(x=[-.92,.92])
        translate([0,0,seam-.08])slot_round([x,-2.84],[x,-1.72],1.08,overall_z-seam+.16);
}
// A separate straight well for each indicator. The two red/green footprints
// in the WIFI/IR wells illuminate the same removable frosted diffuser.
diffuser_d=3.05; diffuser_flange=4.25;
module light_well(p) {
    translate([p[0],p[1],0]) {
        difference(){
            translate([0,0,board_top+1.20]) cylinder(d=6.1,h=seam+.12-board_top-1.20);
            translate([0,0,board_top+1.15]) cylinder(d=4.75,h=seam+.2-board_top-1.15);
        }
        // Three short detents hold the diffuser flange against the lid.
        for(a=[0,120,240]) rotate([0,0,a]) hull(){
            translate([2.30,0,seam-1.84]) cylinder(d=.28,h=.06,$fn=12);
            translate([2.27,0,seam-1.33]) cylinder(d=.49,h=.14,$fn=12);
        }
    }
}
module light_hole(p) {
    translate([p[0],p[1],seam-.05]) cylinder(d=3.32,h=overall_z-seam+.15);
}
module diffuser_shape(){
    cylinder(d1=diffuser_flange-.3,d2=diffuser_flange,h=.27);
    translate([0,0,.25]) cylinder(d=diffuser_flange,h=.80);
    translate([0,0,1.03]) cylinder(d=diffuser_d,h=overall_z-seam+.02);
}
module diffuser_assembled(){
    for(p=indicator_xy) translate([p[0],p[1],seam-1.05]) diffuser_shape();
}
module base_assembled() {
    difference() {
        union() {
            difference() {
                union(){tray();rail_stock();for(c=corners) filter_rails(c);}
                rail_cut();for(c=corners) opt_cut(c);
            }

            for(p=holes) board_foot(p);
            bottom_partition();
        }
        for(p=holes) foot_cut(p);
        case_air_cuts();
        end_keyways();
    }
}

// A free air gap above the metal shield. The antenna is outside the chimney.
esp_unit=radio_envelopes[0];
esp_top=board_top+esp_unit[8];
esp_cx=esp_unit[4]+esp_unit[6]/2;
// Match the entire modeled metal shield at the landing. Keep the
// antenna outside the perimeter. Taper away from the flexible SW1 tip.
esp_cy=esp_unit[5]+esp_unit[7]/2;
esp_w=esp_unit[6]; esp_h=esp_unit[7];
esp_rim=1.20;
esp_upper_y=22.8;
esp_shift=esp_upper_y-esp_cy;
esp_z=esp_top+esp_gap;
esp_bank_y=[-3.45,-1.45,1.45,3.45];
esp_slit_l=8;
esp_slit_w=1.4;
assert(esp_upper_y+5.6+.55 < keys[0][1]+key_tip-key_slot);
assert(esp_unit[5]+esp_h < keys[0][1]-2.0);
assert(sensor_skirt_gap>=0 && sensor_skirt_gap<=.8 && esp_gap>=0 && esp_gap<1.15);
assert(abs(esp_shift)+(esp_h-11.2)/2 < 2.70);
module esp_local(){translate([esp_cx,esp_cy,0]) children();}
module well_shape(w,h,W,H,extra=0){
  translate([-w/2,-h/2,esp_z-extra]) cube([w,h,12.02-esp_z+extra]);
  hull(){
    translate([-w/2,-h/2,12.00]) cube([w,h,.02]);
    translate([-W/2,esp_shift-H/2,14.70]) cube([W,H,.02]);
  }
  translate([-W/2,esp_shift-H/2,14.70]) cube([W,H,seam+.16-14.70+extra]);
}
module esp_duct(){
 esp_local(){
   difference(){
     well_shape(esp_w,esp_h,10.6,11.2);
     well_shape(esp_w-2*esp_rim,esp_h-2*esp_rim,8.6,9.2,.1);
   }
   translate([-4.55,esp_shift-.50,esp_top+3.60]) cube([9.1,1,seam+.16-esp_top-3.60]);
 }
}
module esp_cut(){
 esp_local()translate([0,esp_shift,0]) for(y=esp_bank_y)translate([0,y,seam-.08])
  linear_extrude(height=overall_z-seam+.24)
   hull()for(sign=[-1,1])translate([sign*(esp_slit_l-esp_slit_w)/2,0])
    circle(d=esp_slit_w,$fn=32);
}
// Both baffles follow the two PCB thermal slots. They stop flush at the
// board, never entering the slots. Returns at either end overlap vertically.
dam_path=[[-7.50,49.63],[8.89,49.63],[10.51,51.835],[13.68,51.835],
          [16.05,52.16],[18.26,52.75],[21.50,56.40],[19.22,58.05],[19.22,74.70]];
module rib(za,zb,margin){
    intersection(){
        translate([0,0,za])linear_extrude(height=zb-za)
            union()for(i=[0:len(dam_path)-2])hull()
                for(p=[dam_path[i],dam_path[i+1]])translate(p)circle(d=wall_t_air,$fn=40);
        sheet(za-.04,zb+.04,margin);
    }
}
module air_dam(){
    rib(board_top+wall_gap,seam+.13,wall_t+wall_fit);
    block(side_x,-.32,48.91,50.35,board_bottom+.28,board_top+.24);
    block(18.50,19.94,65.32,y1-wall_t-wall_fit,board_bottom+.28,board_top+.24);
    // Slip-fit tongues continue into blind grooves in the two side walls.
    // These slide straight down as the two halves come together.
    block(-7.15,-6.13,49.13,50.13,board_bottom+.28,seam+.12);
    block(18.72,19.72,73.01,74.05,board_bottom+.28,seam+.12);
}
module end_keyways(){
    // 0.3 mm running fit per side, 1.15 mm skin outside the grooves.
    block(-7.45,-6.35,48.83,50.43,board_bottom,seam+.24);
    block(18.42,20.02,73.25,74.35,board_bottom,seam+.24);
}
module bottom_partition(){
    rib(floor_t-.10,board_bottom-wall_gap,wall_t-.12);
    // Retain the upper/lower overlap against the closed sidewall.
    block(x0+wall_t-.10,-.30,47.60,48.61,floor_t-.10,10.25);
    block(20.24,21.25,65.30,y1-wall_t+.10,floor_t-.10,15.75);
    sensor_local()translate([0,0,floor_t-.10])
        linear_extrude(height=board_bottom-wall_gap-floor_t+.10)
            difference(){circle(r=3.72,$fn=64);circle(r=2.66,$fn=64);}
}
// Side and bottom supply. The open foot stops short of the floor and
// avoids the PCB outline. A divided bridge passes above the antenna.
module esp_feed(){
    for(y=[17.40,27.40])block(side_x,2.10,y,y+1.0,floor_t+.25,seam+.12);
    block(1.10,2.10,17.40,28.40,floor_t+.25,10.95);
    block(1.10,8.65,17.40,28.40,9.68,seam+.12);
    block(8.60,10.38,17.40,28.40,esp_z,seam+.12);
}
module esp_feed_void(){
    // Dual channels avoid a wide unsupported bridge when printed face down.
    for(y=[18.40,23.40]) {
        block(.95,9.26,y,y+4.00,esp_z+1.0,seam+.03);
        block(9.20,11.40,y,y+4.00,esp_z+1.0,13.65);
    }
}
module thermal_blank(){air_dam();vent_skirt();esp_duct();esp_feed();}
module thermal_parts(){difference(){thermal_blank();sensor_void();esp_feed_void();}}
// Additional local conservative component and solder-land envelopes for clearance.
module extras(){
 for(e=[[10.1194,53.40,2.55,1,1],[12.3424,54.30,1,2.55,1],
 [14.73,53.8648,2.53,1,1.2],[14.73,49.623,4.1,1.8,1.5],
 [19.429,48.48,4.1,1.8,1],[19.429,50.766,4.1,1.8,1],
 [25.5,50,2.55,1,1.2],[8.126,46.3464,7.1,4.9,1.75],
 [10.3,57.0314,.96,2.46,.9],[7.7704,57.0314,1.9,1.1,.25]])
 translate([e[0]-e[2]/2,e[1]-e[3]/2,board_top]) cube([e[2],e[3],e[4]]);
}
module lid_assembled(shield=baffle) {
    difference() {
        union() {
            difference() {
                cap();
                for(k=keys) key_window(k);
            }
            for(c=corners) lid_retainer(c);
            if(shield) for(c=corners) opt_baffle(c);

            for(p=indicator_xy) light_well(p);
            for(p=holes) lid_clamp(p);
            for(k=keys) key_leaf(k);
            thermal_blank();
        }
        for(p=holes) lid_hole(p);
        key_marks(keys[0],1);
        key_marks(keys[1],2);
        vent_cut();
        esp_feed_void();
        esp_cut();
        for(p=indicator_xy) light_hole(p);
    }
}
module emitter(c) {
    n=c[0]; p=c[1];
    translate([p[0],p[1],board_top]) rotate([0,0,atan2(n[1],n[0])-90]) {
        // Full footprint envelope including leads, F.Fab lens tip at 3.175 mm.
        color([.26,.28,.27]) translate([-2.64,-.686,0]) cube([5.28,1.448,2.75]);
        color([.35,.42,.40]) linear_extrude(height=2.75)
            polygon([[-2.12,.70],[2.12,.70],[1.78,1.83],[-1.78,1.83]]);
        color([.44,.64,.69]) translate([0,1.8288,1.375]) sphere(r=1.3462,$fn=28);
    }
}
module receiver(c) {
    n=c[0]; p=c[2];
    translate([p[0],p[1],board_top]) rotate([0,0,atan2(n[1],n[0])-90]) {
        color([.16,.17,.17]) translate([-2.5,-1.4,0]) cube([5,2.8,6.95]);
        color([.15,.16,.17]) translate([0,1.4,3.5]) sphere(r=2.0,$fn=24);
    }
}
module hardware() {
    extras();
    color([.17,.39,.30])
        translate([0,0,board_bottom]) linear_extrude(height=board_t)
            difference() {
                polygon(board_outline);
                for(p=holes) translate(p) circle(d=2.7);
                for(s=board_slots) polygon(s);
            }
    for(c=corners) { emitter(c);receiver(c); }
    for(k=keys) translate([k[0],k[1],board_top]) {
        color([.46,.48,.49]) translate([-2.4,-2,0]) cube([4.8,4,1.25]);
        color([.25,.25,.25]) translate([0,0,1.2]) cylinder(d=2.9,h=switch_h-1.2);
    }
    // USB shell and opening for the plug.
    color("Silver") difference(){
        translate([usb_xy[0]-4.47,usb_xy[1],board_top]) cube([8.94,7.35,3.31]);
        translate([usb_xy[0]-3.75,usb_xy[1]-.1,board_top+0.55]) cube([7.5,5.4,2.28]);
    }
    for(m=radio_envelopes) {
        color([.16,.34,.27]) translate([m[0],m[1],board_top]) cube([m[2],m[3],.82]);
        color("Silver") translate([m[4],m[5],board_top+.82]) cube([m[6],m[7],m[8]-.82]);
    }
    for(ic=chip_envelopes) color([.18,.19,.18])
        translate([ic[0]-ic[2]/2,ic[1]-ic[3]/2,board_top]) cube([ic[2],ic[3],ic[4]]);
    // Component envelopes, including the electrolytic capacitor and bottom-side resistors.
    for(e=part_envelopes) translate([e[0],e[1],e[6]?board_bottom-e[5]:board_top])
        rotate([0,0,e[2]]) color(e[7]==2?"Silver":e[7]==1?[.61,.47,.30]:[.2,.2,.2])
            if(e[7]==2) cylinder(d=e[3],h=e[5]);
            else translate([-e[3]/2,-e[4]/2,0]) cube([e[3],e[4],e[5]]);
    color([.53,.55,.54]) translate([sensor_xy[0]-.75,sensor_xy[1]-.75,board_top]) cube([1.50,1.50,sensor_h]);
}
module printable_base(){translate([-x0,-y0,0]) base_assembled();}
module printable_lid(shield=baffle){translate([-x0,y1,overall_z]) rotate([180,0,0]) lid_assembled(shield);}
// Coupons keep the actual insertion length, including the PCB and 0.12 mm clearance.
module test_lower() {
    difference() {
        translate([-5,-5,0]) cube([10,10,board_top+.12]);
        foot_cut([0,0]);
        translate([0,0,board_bottom-.02]) cylinder(d=2.70,h=board_t+.20);
    }
}
module test_upper() {
    translate([0,0,overall_z]) rotate([180,0,0]) difference() {
        union(){translate([-5,-5,seam]) cube([10,10,overall_z-seam]);lid_clamp([0,0]);}
        lid_hole([0,0]);
    }
}
// Lightweight open inspection jig: same nominal contacts, bosses and
// four seam tabs, but no switch actuators or retainer features.
module gauge_plan(){
  module link(a,b,d=5.8){hull()for(p=[a,b]) translate(p)circle(d=d);}
  intersection(){
    outline();
    union(){
      for(k=[0:3])link(holes[k],holes[(k+1)%4]);
      for(k=[0:3])link(holes[k],[k==0 || k==3 ? x0 : x1,holes[k][1]],5.6);
      link(holes[0],sensor_xy,6.3);
      link(holes[3],[esp_cx,esp_cy],6.5);
      translate([esp_cx,esp_cy])square([13.2,14.8],center=true);
    }
  }
}
module gauge_body(){
  difference(){
    union(){
      translate([0,0,seam])linear_extrude(height=overall_z-seam)gauge_plan();
      for(p=holes)lid_clamp(p);
      vent_skirt();esp_duct();
    }
    for(p=holes)lid_hole(p);
    vent_cut();esp_cut();
  }
}
// Old 1.35 mm M2 Direct channel only, placed on the inboard side.
// A slim flat shim with a larger opening than the original 25 x 9.7 window.
shim_thickness=0.40;
module frame_blank(w,h,r) {
    offset(r=r,$fn=24) square([w-2*r,h-2*r],center=true);
}
module old_case_shim() {
   translate([13.19,5.43,0]) linear_extrude(height=shim_thickness)
      difference(){frame_blank(26.38,10.86,.23);frame_blank(25.26,10.00,.10);}
}
module printed_gauge(n=1) {
    // Same insertion length, thickness faces, ramp, 45 degree raster orientation,
    // vertical opening and side capture as the functional channel.
    translate([13,13,0]) rotate([0,0,45]) translate([0,0,-filter_z+1.4])
       difference(){
           union(){
             translate([-14.7,-support_d,filter_z-1.4]) cube([29.4,support_d,seam-filter_z+1.4]);
             translate([-15.5,-6,filter_z-1.4]) cube([31,6,1.4]);
           }
           cut_local(4.2,(n-1)*.05);
           for(i=[0:n-1]) translate([3*(i-(n-1)/2),-5.99,filter_z-1.5])
                cylinder(r=.90,h=1.7,$fn=24);
       }
}
if(part=="gauge1") printed_gauge(1);
else if(part=="gauge2") printed_gauge(2);
else if(part=="gauge3") printed_gauge(3);
else if(part=="shim") old_case_shim();
else if(part=="vent-test") translate([-x0,y1,overall_z])rotate([180,0,0])gauge_body();
else if(part=="test-lower") translate([5,5,0]) test_lower();
else if(part=="test-upper") translate([5,5,0]) test_upper();
else if(part=="base") printable_base();
else if(part=="lid") printable_lid();
else if(part=="lid-shield") printable_lid(true);
else if(part=="usb-insert") print_insert();
else if(part=="usb-easy") print_insert(false,1);
else if(part=="usb-firm") print_insert(false,3);
else if(part=="usb-wide") print_insert(true);
else if(part=="insert_assembled") usb_insert();
else if(part=="fit-test") translate([-x0,-y0,0]) intersection(){
    difference(){
        union(){tray();rail_stock();filter_rails(corners[3]);}
        rail_cut();opt_cut(corners[3]);
    }
    // A narrow strip along the rear and rear-left edges, without board posts.
    translate([0,0,-.10]) linear_extrude(height=seam+.2)
        polygon([[-15,-12],[43,-12],[43,1],[11,1],[-7,19],[-15,19]]);
}
else if(part=="body_assembled") base_assembled();
else if(part=="lid_assembled") lid_assembled();

else if(part=="thermal_parts") thermal_parts();
else if(part=="hardware") hardware();
else if(part=="filters") filter_glass();
else if(part=="diffusers_assembled") diffuser_assembled();
else if(part=="light_diffuser") diffuser_shape();
else if(part=="layout"){printable_base();translate([0,y1-y0+5,0]) printable_lid();translate([0,2*(y1-y0+5),0]) print_insert();}
else if(part=="cutaway" || part=="assembly" || part=="exploded") {
    color([.17,.18,.18]) base_assembled();
    hardware();

    color([.26,.28,.29]) translate([0,0,part=="exploded"?18:0]) usb_insert();
    if(part!="cutaway") color([.12,.13,.13,.82]) filter_glass();
    if(part!="cutaway") color([.89,.89,.84,.85]) translate([0,0,part=="exploded"?25:0]) diffuser_assembled();
    if(part!="cutaway") color([.27,.28,.29]) translate([0,0,part=="exploded"?25:0]) lid_assembled();
} else if(part!="library") assert(false,"Unknown part");






