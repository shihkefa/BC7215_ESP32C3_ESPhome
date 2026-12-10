import esphome.codegen as cg
import esphome.config_validation as cv
import esphome.final_validate as fv
from esphome.components import uart, text_sensor, binary_sensor
from esphome.components.bc7215a.climate import BC7215AClimate
from esphome.const import CONF_ID

DEPENDENCIES = ["uart", "climate", "wifi"]
AUTO_LOAD = ["text_sensor", "binary_sensor"]
ns = cg.esphome_ns.namespace("mijia_bc7215")
MijiaBridge = ns.class_("MijiaBridge", cg.Component, uart.UARTDevice)

CONFIG_SCHEMA = cv.Schema({
    cv.GenerateID(): cv.declare_id(MijiaBridge),
    cv.Required("climate_id"): cv.use_id(BC7215AClimate),
    cv.Optional("poll_interval", default="1s"): cv.All(cv.positive_time_period_milliseconds,
        cv.Range(min=cv.TimePeriod(milliseconds=500), max=cv.TimePeriod(seconds=10))),
    cv.Optional("status"): text_sensor.text_sensor_schema(),
    cv.Optional("diagnostic"): text_sensor.text_sensor_schema(),
    cv.Optional("recent_response"): binary_sensor.binary_sensor_schema(),
}).extend(cv.COMPONENT_SCHEMA).extend(uart.UART_DEVICE_SCHEMA)

def validate_ports(config):
    full = fv.full_config.get()
    controller = next((c for c in full.get("climate", []) if c.get("id") == config["climate_id"]), None)
    if controller and controller.get("uart_id") == config["uart_id"]:
        raise cv.Invalid("12G and BC7215 require separate UART buses (115200 8N1 / 19200 8N2)")
    logger = full.get("logger", {})
    if logger.get("hardware_uart", "USB_SERIAL_JTAG") != "USB_SERIAL_JTAG" and logger.get("baud_rate", 115200):
        raise cv.Invalid("Use USB_SERIAL_JTAG logging: both ESP32-C3 UARTs are in use")
    return config

FINAL_VALIDATE_SCHEMA = cv.All(validate_ports, uart.final_validate_device_schema(
    "mijia_bc7215", baud_rate=115200, require_tx=True, require_rx=True,
    data_bits=8, parity="NONE", stop_bits=1))

async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    await uart.register_uart_device(var, config)
    cg.add(var.set_climate(await cg.get_variable(config["climate_id"])))
    cg.add(var.set_poll_interval(config["poll_interval"]))
    if "status" in config:
        cg.add(var.set_status_sensor(await text_sensor.new_text_sensor(config["status"])))
    if "diagnostic" in config:
        cg.add(var.set_diagnostic_sensor(await text_sensor.new_text_sensor(config["diagnostic"])))
    if "recent_response" in config:
        cg.add(var.set_connected_sensor(await binary_sensor.new_binary_sensor(config["recent_response"])))
