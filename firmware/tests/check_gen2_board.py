"""Cross-check ESPHome-generated main.cpp against the Gen2 PCB IPC-D-356 netlist."""
import re
from pathlib import Path
import argparse
p=argparse.ArgumentParser()
p.add_argument("main",type=Path)
p.add_argument("netlist",type=Path)
a=p.parse_args()
s="\n".join(line for line in a.main.read_text(encoding="utf-8").splitlines() if not line.strip().startswith("//"))
nets={}
for line in a.netlist.read_text(encoding="ascii").splitlines():
    match=re.match(r"^3[12]7(.{17})(\w+)\s+-(\w+)",line)
    if match:
        net,part,pin=match.groups()
        nets[part+"."+pin]=net.strip()
def same(*refs):
    assert len(set(nets[r] for r in refs))==1,refs
def has(*required):
    for r in required:
        assert r in s,r
gpio=dict(re.findall(r"(\w+)->set_pin\(::GPIO_NUM_(\d+)\);",s))
u1={0:12,1:13,2:5,3:6,4:18,5:19,6:20,7:21,8:22,9:23,10:16}
def check(call,num,*refs):
    obj=re.search(re.escape(call)+r"\((\w+)\);",s)[1]
    assert gpio[obj]==str(num),(call,gpio[obj])
    same("U1."+str(u1[num]),*refs)
check("ir_uart->set_tx_pin",3,"U3.2")
check("ir_uart->set_rx_pin",4,"U3.7")
check("ac_controller->set_mod_pin",6,"U3.3")
check("ac_controller->set_busy_pin",5,"U3.6")
check("mijia_uart->set_tx_pin",0,"U7.4")
check("mijia_uart->set_rx_pin",1,"U7.3")
for bus,baud,stop in [('ir_uart',19200,2),('mijia_uart',115200,1)]:
    has(f'{bus}->set_baud_rate({baud})',f'{bus}->set_data_bits(8)',f'{bus}->set_stop_bits({stop})',f'{bus}->set_parity(uart::UART_CONFIG_PARITY_NONE)')
has("mijia_controller->set_uart_parent(mijia_uart)","ac_controller->set_uart_parent(ir_uart)","mijia_controller->set_poll_interval(1000)")
check("ir_pair_key->set_pin",9,"SW1.1")
check("smart_home_pair_key->set_pin",10,"SW2.1")
same("SW1.2","SW2.2","U3.8")
same("U1.22","R29.2")
same("U1.3","U3.1","U6.3","U13.16","R14.1","R16.1","R29.1")
same("U1.23","R14.2")
same("U1.5","R16.2")
same("U1.1","U13.1","U13.2","U13.3","U13.8","U6.4","U3.8")
assert "8" not in gpio.values() and "pairing_rgb" not in s
has('set_update_interval(20);', 'ac_controller->panel_cancel_or_forget(', 'ac_controller->next_match()', 'gen2_portal->request_manual_ap()', 'gen2_portal->ap_tick()', 'wechat_gate->publish_state(active)', 'mijia_controller->configured()', 'network_wifi->is_connected()', 'panel.update(sensor_i2c,', 'ac_controller->remote_pairing()', 'ac_controller->is_pairing()', 'open_matter_from_pair_key','mijia_controller->start_pairing()', 'matter_controller->open_commissioning_window()', 'ac_controller->wechat_tick(true)', 'set_update_interval(100);', 'mijia_controller->set_panel_diagnostic(')
assert 'network_wifi->set_power_save_mode(wifi::WIFI_POWER_SAVE_LIGHT)' in s
assert not any(x in s for x in ('wechat_timeout', 'CloseWeChatBLE', 'wechat_gate->publish_state(true)'))
assert s.count('wechat_gate->publish_state(active)')==1 and 'App.register_switch(wechat_gate' not in s
assert 'network_wifi->enable()' not in s and 'wifi.enable:' not in s
assert s.count('gen2_portal->request_manual_ap()')==1
assert s.count('gen2_portal->start_boot_ap()')==1
assert s.count('gen2_portal->set_room_temperature(room_sht40->room_temperature())')==1
assert s.count('gen2_portal->toggle_wifi()')==1
assert re.search(r'sw2\.sample\([^{}]+\)\s*\{\s*case gen2::Gesture::THREE:\s*gen2_portal->toggle_wifi\(\);\s*break;\s*case gen2::Gesture::TEN:\s*gen2_portal->request_manual_ap\(\);',s)
assert 'if (!network_wifi->is_disabled()) open_matter_from_pair_key->execute()' in s
same("U1.26","J1.A7","J1.B7")
same("U1.27","J1.A6","J1.B6")
has('UART_SELECTION_USB_SERIAL_JTAG','bc7215-gen2-XXXXXX','network_wifi->set_ap_timeout(0)', 'network_wifi->set_enable_on_boot(false)', 'App.register_binary_sensor(wechat_gate', 'matter_controller->start_after_wifi()')
same("U1.5","U6.2","U13.14")
same("U1.21","U6.1","U13.15")
has('sensor_i2c->set_scl_pin(2)','sensor_i2c->set_sda_pin(7)','room_sht40->set_i2c_address(0x44)','panel_io->set_i2c_address(0x20)','room_sht40->set_i2c_bus(sensor_i2c)','panel_io->set_i2c_bus(sensor_i2c)','ac_controller->set_paired(ir_paired_status)')
for i,led in enumerate(('wifi_red','wifi_green','ir_red','ir_green')):
    obj=re.search(led+r'->set_pin\((\w+)\);',s)[1]
    has(obj+'->set_parent(panel_io)',obj+f'->set_pin({i})',obj+'->set_inverted(true)')
    assert nets[f'U13.{i+4}']==led.upper()+'_K'
for rx,pin in zip([2,9,10,11],[1,2,4,5]):
    same(f'U{rx}.1',f'U12.{pin}')
same("U12.6","U3.4")
same("U3.5","U4.1")
same("U4.6","Q1.1")
same("Q1.3","JP2.1")
for tx,r in zip([3,4,5,6],[4,6,7,8]):
    same("JP2.2",f"D{tx}.1")
    same(f"D{tx}.2",f"R{r}.2")
    assert nets[f"R{r}.1"]=="+5V"
print("PASS Gen2 board vs generated firmware: dual UART, MOD/BUSY, buttons, native USB, I2C, LEDs, four IR paths, BLE service interval")
