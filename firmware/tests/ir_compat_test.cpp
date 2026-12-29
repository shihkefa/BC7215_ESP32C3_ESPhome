// Desktop-only regression for the single-frame 0x30/134-bit family.
// The 24 C fan variants are synthetic. Their 134-bit prefix comes from
// the vendor library, and their extended tail uses the existing AUTO fixture.
#include "bc7215a_climate.h"
#include "pairing_fingerprint.h"
#include <iostream>

using namespace esphome;
using namespace esphome::bc7215a;
using Packet = bc7215DataMaxPkt_t;

// Same reference captures as vendor_core_test.cpp.
static const Packet COOL25{275, {
    0x09,0x09,0x20,0x50,2,0,0,0,0x4e,0x48,0,0x81,0x13,0,0,0,0x70,
    0x42,2,8,0,0x94,0,0,0,0,0,0,4,0x80,0,0,0x81,0x14,1}};
static const Packet COOL24{273, {
    0x09,0x08,0x20,0x50,2,0,0,0x80,0x4d,0x40,0,0x81,0x13,0,0,0,0x6c,
    2,2,8,0,0x94,0,0,0,0,0,0,1,0x20,0,0x40,0,0x45,0}};

static Packet with_length(Packet p, unsigned bits) {
  p.bitLen = bits;
  if (bits % 8) p.data[bits / 8] &= (1u << (bits % 8)) - 1;
  const unsigned bytes = (bits + 7) / 8;
  memset(p.data + bytes, 0, sizeof(p.data) - bytes);
  return p;
}

static Packet extended(const Packet &prefix) {
  assert(prefix.bitLen == 134);
  Packet p = COOL24;
  // Copy both 67-bit blocks and the repeated 24-bit header bit by bit.
  for (unsigned i = 0; i < 158; ++i) {
    const unsigned src = i % 134;
    const bool high = prefix.data[src / 8] & (1u << (src % 8));
    const unsigned mask = 1u << (i % 8);
    p.data[i / 8] = (p.data[i / 8] & ~mask) | (high ? mask : 0u);
  }
  return p;
}

// Deliver a full composite RX message through the production UART parser.
struct Wire : Stream {
  std::vector<uint8_t> data;
  size_t pos = 0;
  int available() override { return static_cast<int>(data.size() - pos); }
  int peek() override { return available() ? data[pos] : -1; }
  int read() override { return available() ? data[pos++] : -1; }
  void flush() override {}
  size_t write(uint8_t) override { return 1; }
  void stuff(uint8_t value) {
    if (value == 0x7a || value == 0x7b) {
      data.push_back(0x7b);
      value |= 0x80;
    }
    data.push_back(value);
  }
  void feed(const Packet &p) {
    assert(!available());
    data.clear();
    pos = 0;
    for (int i = 0; i < (p.bitLen + 7) / 8; ++i) stuff(p.data[i]);
    stuff(0xb5);
    stuff(p.bitLen & 0xff);
    stuff(p.bitLen >> 8);
    data.push_back(0x7a);
    const uint8_t format[33] = {
        0x35,0x14,0x5d,0x0d,0x5d,0x14,0x5d,0x3d,0x5d,0x1e,0x95,
        0x99,0xdf,5,0x93,5,0xff,0,0,0x23,0x90,0x43,0xa0,0x43,0,
        0x66,0x90,0x86,0xa0,0x86,0,0xb1,0xa0};
    for (uint8_t v : format) stuff(v);
    data.push_back(0x7a);
    data.push_back(0x7a);
  }
};

int main() {
  uart::UARTComponent bus;
  UARTStream stream(&bus);
  Wire wire;
  BC7215 driver(wire, BC7215::MOD_HIGH, BC7215::BUSY_NC);
  BC7215AC ac(driver);
  BC7215AClimate c;
  InternalGPIOPin mod, busy;
  text_sensor::TextSensor status;
  c.ac_ = &ac;
  c.driver_ = &driver;
  c.stream_ = &stream;
  c.mod_ = &mod;
  c.busy_ = &busy;
  c.status_ = &status;

  uint32_t seq = 0;
  assert(c.ir_diagnostics().seq == 0);
  auto event = [&](unsigned bits, unsigned flags, unsigned sig, unsigned segments,
                   bool recovered, const char *reason) {
    const auto e = c.ir_diagnostics();
    ++seq;
    assert(e.seq == seq && c.ir_diagnostics().seq == seq);
    assert(e.bits == bits && e.status == flags && e.signature == sig);
    assert(e.segments == segments && e.recovered == recovered);
    assert(std::string(e.result) == reason);
    assert(e.paired == c.paired_ok_ && e.source == 0);
    assert(std::string(e.phase) == (c.paired_ok_ ? "listen" : "pair"));
    assert(strlen(e.profile) == (c.paired_ok_ ? 8u : 0u));
    if (std::string(reason) != "ok") {
      assert(e.temperature == -1 && e.fan == -1 && e.mode == -1 && e.power == -1);
    }
    return e;
  };

  auto inject = [&](const Packet &p, uint8_t flags = 0xb5, uint8_t sig = 0x35,
                    int count = 1) {
    ac.sampleCount = count;
    for (int i = 0; i < count; ++i) {
      ac.sampleData[i] = p;
      ac.sampleStatus[i] = flags;
      ac.sampleFormat[i] = c.saved_.base.format[0];
      ac.sampleFormat[i].signature.inByte = sig;
    }
    c.received_();
  };

  // A short 25 C sample must never establish a pairing, even if all prefix
  // checks would succeed when listening. A 24 C long sample cannot pair either.
  c.phase_ = c.PAIR;
  const auto empty_prefs = preferences;
  for (unsigned bits = 265; bits <= 272; ++bits) {
    inject(with_length(COOL25, bits));
    event(bits, 0xb5, 0x35, 1, false, "length");
    assert(!c.paired_ok_ && c.phase_ == c.PAIR && preferences == empty_prefs);
  }
  inject(COOL24);
  event(273, 0xb5, 0x35, 1, false, "unmatched");
  assert(!c.paired_ok_ && c.phase_ == c.PAIR && preferences == empty_prefs);
  for (unsigned bits = 273; bits <= 275; ++bits) {
    c.phase_ = c.PAIR;
    c.paired_ok_ = false;
    inject(with_length(COOL25, bits));
    event(bits, 0xb5, 0x35, 1, true, "paired");
    assert(c.paired_ok_ && c.phase_ == c.LISTEN);
    assert(c.saved_.base.count == 1 && c.saved_.base.data[0].bitLen == 134);
    assert(c.saved_.base.status[0] == 0x30 && c.saved_.base.format[0].signature.inByte == 0x30);
  }
  const auto prefs = preferences;
  const auto fingerprint = pairing_fingerprint(c.saved_);
  auto reset = [&]() {
    c.candidate_ = c.saved_;
    assert(c.apply_pairing_(c.candidate_));
    c.current_ = Settings{30, 2, 3, false};
    c.desired_ = c.current_;
    c.known_ = true;
    c.rx_watch_ = false;
  };
  auto verify = [&](int fan, unsigned publications, unsigned bits) {
    const bool ext = bits != 134;
    const auto e = event(bits, ext ? 0xb5 : 0x30, ext ? 0x35 : 0x30, 1, ext, "ok");
    assert(e.temperature == 24 && e.fan == fan && e.mode == 1 && e.power == 1);
    assert(c.phase_ == c.LISTEN && c.paired_ok_ && c.known_ && !c.rx_watch_);
    assert(c.publishes == publications + 1);
    assert(c.current_.power && c.current_.temperature == 24);
    assert(c.current_.mode == 1 && c.current_.fan == fan);
    assert(pairing_fingerprint(c.candidate_) == fingerprint);
    assert(pairing_fingerprint(c.saved_) == fingerprint && preferences == prefs);
  };

  for (int fan = 0; fan < 4; ++fan) {
    reset();
    const auto *v = bc7215_ac_set(24 - 16, 1, fan, KEY_FAN);
    if (v && !v->bitLen)
      v = reinterpret_cast<const bc7215CombinedMsg_t *>(v)->body.msg.datPkt;
    assert(v && v->bitLen == 134);
    Packet prefix{134, {}};
    memcpy(prefix.data, v->data, 17);
    reset();
    auto before = c.publishes;
    inject(prefix, 0x30, 0x30);
    verify(fan, before, 134);
    const auto frame = extended(prefix);
    for (unsigned bits = 265; bits <= 275; ++bits) {
      reset();
      driver.resetReceiveState();
      ac.startCapture();
      ac.setCaptureProfile(1, c.candidate_.base.data, c.candidate_.base.status);
      wire.feed(with_length(frame, bits));
      assert(wire.available() == (bits <= 272 ? 73 : 74));
      bool captured = ac.signalCaptured();
      assert(!wire.available());
      if (!captured) {
        test_time += 220;
        captured = ac.signalCaptured();
      }
      assert(captured && ac.sampleCount == 1 && ac.sampleData[0].bitLen == bits);
      assert(ac.sampleStatus[0] == 0xb5 && ac.sampleFormat[0].signature.inByte == 0x35);
      before = c.publishes;
      c.received_();
      verify(fan, before, bits);
    }
  }

  // An invalid packet must leave published, working, desired and saved state unchanged.
  auto rejected = [&](const Packet &p, const char *reason, uint8_t flags = 0xb5,
                      uint8_t sig = 0x35, int segments = 1) {
    const auto published = c.publishes;
    const auto candidate = pairing_fingerprint(c.candidate_);
    inject(p, flags, sig, segments);
    event(p.bitLen, flags, sig, segments, false, reason);
    assert(c.phase_ == c.LISTEN && c.paired_ok_ && c.known_);
    assert(c.publishes == published);
    for (const Settings &s : {c.current_, c.desired_})
      assert(s.temperature == 30 && s.mode == 2 && s.fan == 3 && !s.power);
    assert(pairing_fingerprint(c.candidate_) == candidate);
    assert(pairing_fingerprint(c.saved_) == fingerprint && preferences == prefs);
  };
  reset();
  for (unsigned bits : {264u, 276u}) rejected(with_length(COOL24, bits), "length");
  for (unsigned bits = 265; bits <= 272; ++bits) {
    const Packet p = with_length(COOL24, bits);
    // Block markers, each checksum, repeated headers and extension markers.
    for (unsigned pos : {24u, 32u, 63u, 91u, 99u, 130u, 134u, 157u, 158u, 166u, 173u}) {
      auto bad = p;
      bad.data[pos / 8] ^= 1u << (pos % 8);
      const char *reason = pos == 63 || pos == 130 ? "checksum" :
                           pos == 134 || pos == 157 ? "repeat" : "header";
      rejected(bad, reason);
    }
    rejected(p, "decoder", 0xb3, 0x33);
    rejected(p, "decoder", 0xb5, 0x33);
    rejected(p, "incomplete", 0xff, 0x35);
    rejected(p, "segments", 0xb5, 0x35, 2);
    reset();
    c.candidate_.base.data[0].bitLen = 135;
    rejected(p, "decoder");
    reset();
    c.candidate_.base.status[0] = 0x31;
    rejected(p, "decoder");
    reset();
    c.candidate_.base.count = 2;
    rejected(p, "decoder");
    reset();
  }
  // Synthetic damage matching the status, first reported length and segment
  // counts seen during the direction test. No raw payload was recorded.
  struct BadSample { unsigned bits, status, sig, segments; };
  for (const auto &s : {BadSample{82,0xb1,0x31,2}, BadSample{84,0xb1,0x31,3},
                        BadSample{30,0xb5,0x35,1}, BadSample{18,0xb7,0x37,3},
                        BadSample{15,0xb4,0x34,3}, BadSample{11,0xb6,0x36,4}}) {
    reset();
    rejected(with_length(COOL24, s.bits), s.status == 0xb5 ? "length" : "decoder",
             s.status, s.sig, s.segments);
    const auto count = c.publishes;
    inject(with_length(COOL24, 134), 0x30, 0x30);
    verify(0, count, 134);
  }
  std::cout << "PASS 6 synthetic malformed samples: keep state and accept next intact native sample\n";
  std::cout << "PASS IR compatibility: 24 C four fans, 4 native frames, 32 short + 12 long "
               "simulated UART frames, strict pairing and rejection guards\n";
}
