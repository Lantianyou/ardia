import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const patch = readFileSync(new URL("../../../engine/patches/chromium-mac-known-screens-off-main.patch", import.meta.url), "utf8");
const added = patch.slice(patch.indexOf("\n--- a/")).split("\n").filter((line) => /^\+(?!\+\+ )/.test(line)).map((line) => line.slice(1)).join("\n");
const screens = added.match(/struct ScreenKey \{[^]+?(?=\nbool MayAskAboutScreensOffMain)/)[0];

const program = (screens) => `
#import <Foundation/Foundation.h>
#include <algorithm>
#include <cstdio>
#include <string>
#include <vector>
#include <set>
#include <functional>
using CGDirectDisplayID = uint32_t;
@class NSScreen;
${screens}
struct Monitor { std::string id; int number; int area; };
static ScreenKey Key(const Monitor& m) { return {(CGDirectDisplayID)m.number, NSMakeRect(m.number * 1000, 0, 900, 900), 1, @{}}; }
static ScreenDetails Truth(const Monitor& m) { return {NSMakeRect(m.number * 1000, 0, 900, 900 - m.area), 60, 0, false, m.id}; }
struct World {
  std::vector<Monitor> plugged{{"A", 1, 10}, {"B", 2, 10}};
  KnownScreens known{true};
  std::vector<ScreenAnswer> question; bool open = false, answered_since_notice = true;
  std::vector<std::pair<ScreenKey, ScreenDetails>> shown;
  int direct = 0, open_questions = 0, most_open = 0, rebuilds_without_change = 0;
  void Build() {
    shown.clear(); std::vector<ScreenKey> keys;
    for (auto& m : plugged) { ScreenKey k = Key(m); const ScreenDetails* d = known.Find(k); ScreenDetails use; if (d) use = *d; else { direct++; use = Truth(m); known.Learn(k, use); } shown.push_back({k, use}); keys.push_back(k); }
    known.KeepListed(keys);
  }
  void Ask() { if (!known.Ask()) return; open = true; open_questions++; most_open = std::max(most_open, open_questions); question.clear(); for (auto& m : plugged) question.push_back({nil, Key(m), Truth(m)}); }
  void Notice() { Build(); Ask(); }
  void Answer(bool nonsense) {
    if (!open) return;
    auto got = question; if (nonsense) for (auto& a : got) a.details.visible_frame = NSZeroRect;
    open = false; open_questions--;
    auto out = known.Answer(got);
    if (out.changed) Build();
    if (out.ask_again) Ask();
  }
  void Late() { if (known.GiveUpWaiting()) Build(); }
  bool Right() { if (shown.size() != plugged.size()) return false; for (size_t i = 0; i < shown.size(); i++) { auto t = Truth(plugged[i]); if (shown[i].second.name != t.name || !NSEqualRects(shown[i].second.visible_frame, t.visible_frame)) return false; } return true; }
};
int main() {
  const int kinds = 9, length = 5; long total = 1, bad = 0, many = 0, loops = 0, spoiled = 0, late = 0, stale = 0, stuck = 0; for (int i = 0; i < length; i++) total *= kinds;
  for (long code = 0; code < total; code++) @autoreleasepool {
    World w; w.Build(); w.direct = 0; bool overdue = false; long c = code;
    for (int i = 0; i < length; i++, c /= kinds) {
      int k = c % kinds; const bool right = w.Right();
      switch (k) {
        case 0: w.plugged[0].area += 7; w.Notice(); break;
        case 1: w.plugged[0].id += "x"; w.Notice(); break;
        case 2: if (w.plugged.size() > 1) w.plugged.pop_back(); w.Notice(); break;
        case 3: if (w.plugged.size() < 2) { w.plugged.push_back({"C" + std::to_string(i), 2, 20}); w.Notice(); stale += w.shown[1].second.name != w.plugged[1].id; } else w.Notice(); break;
        case 4: w.Notice(); break;
        case 5: w.Answer(false); break;
        case 6: w.Answer(true); break;
        case 7: w.Late(); break;
        case 8: if (w.plugged.size() > 1) std::swap(w.plugged[0].id, w.plugged[1].id); w.Notice(); break;
      }
      if ((k == 5 || k == 6) && right && !w.Right() && true) spoiled++;
      if (k == 7 && w.open) overdue = true;
      if (k == 5 || k == 6) overdue = false;
      if (overdue && !w.Right() && true) late++;
    }
    int turns = 0; while (w.open && turns < 10) { w.Answer(false); turns++; }
    if (turns > 2) loops++;
    if (w.most_open > 1) many++;
    bad += !w.Right();
    w.direct = 0; w.Notice(); stuck += w.direct != 0;
  }
  World quiet; quiet.Build(); quiet.direct = 0; for (int i = 0; i < 50; i++) { quiet.Notice(); quiet.plugged[0].area++; } int asked = quiet.direct;
  printf("%ld %ld %ld %ld %ld %ld %ld %ld %d", total, bad, many, loops, spoiled, late, stale, stuck, asked);
}
`;

const after = patch.slice(patch.indexOf("\n--- a/")).split("\n").filter((line) => /^[ +](?!\+\+ )/.test(line)).map((line) => line.slice(1)).join("\n");
const waiting = after.match(/  void AskAboutKnownScreens\(\) \{[^]+?  void OnScreenAnswerOverdue\(\) \{[^]+?\n  \}\n/)[0];
const limit = added.match(/constexpr base::TimeDelta kScreenAnswerTimeout = .+;/)[0];

const clock = (waiting) => `
#import <Foundation/Foundation.h>
#include <algorithm>
#include <functional>
#include <memory>
#include <string>
#include <vector>
#define FROM_HERE 0
using CGDirectDisplayID = uint32_t;
@interface FakeScreen : NSObject
@property(class, readonly) NSArray<FakeScreen*>* screens;
@end
@implementation FakeScreen
+ (NSArray<FakeScreen*>*)screens { static NSArray* one = @[ [FakeScreen new] ]; return one; }
@end
#define NSScreen FakeScreen
namespace base {
using TimeDelta = double;
constexpr double Seconds(double seconds) { return seconds; }
double now = 0;
struct OneShotTimer {
  double due = -1;
  std::function<void()> act;
  bool IsRunning() const { return due >= 0; }
  void Start(int, double after, std::function<void()> then) { due = now + after; act = then; }
  void Stop() { due = -1; }
  void Tick() { if (IsRunning() && now >= due) { due = -1; act(); } }
};
struct MayBlock {};
enum class TaskPriority { USER_VISIBLE };
enum class TaskShutdownBehavior { CONTINUE_ON_SHUTDOWN };
struct TaskTraits { MayBlock block; TaskPriority priority; TaskShutdownBehavior shutdown; };
struct Runner {
  std::vector<std::function<void()>> open;
  void PostTaskAndReplyWithResult(int, auto ask, auto reply) { open.push_back([=] { reply(ask()); }); }
};
struct ThreadPool { static std::shared_ptr<Runner> CreateSequencedTaskRunner(TaskTraits) { return std::make_shared<Runner>(); } };
template <class T> struct WeakPtrFactory { T* self; T* GetWeakPtr() { return self; } };
template <class T> std::function<void()> BindOnce(void (T::*act)(), T* self) { return [=] { (self->*act)(); }; }
template <class T, class A> auto BindOnce(void (T::*act)(A), T* self) { return [=](A given) { (self->*act)(given); }; }
template <class R, class A> auto BindOnce(R (*ask)(A), A&& given) { return [=] { return ask(given); }; }
}
${limit}
${screens}
ScreenKey KeyForScreen(NSScreen*) { return {1, NSMakeRect(0, 0, 900, 900), 1, @{}}; }
const ScreenDetails kTruth = {NSMakeRect(0, 0, 900, 890), 60, 0, false, "A"};
std::vector<ScreenAnswer> AskAboutScreens(std::vector<ScreenAnswer> screens) { for (auto& each : screens) each.details = kTruth; return screens; }
struct ScreenMac {
  KnownScreens known_screens_{true};
  std::shared_ptr<base::Runner> screen_questions_;
  base::OneShotTimer screen_answer_timer_;
  base::WeakPtrFactory<ScreenMac> weak_factory_{this};
  double first_direct = -1, last_direct = -1;
  void OnNSScreensMayHaveChanged() { if (!known_screens_.Find(KeyForScreen(nil))) { last_direct = base::now; if (first_direct < 0) first_direct = base::now; known_screens_.Learn(KeyForScreen(nil), kTruth); } }
${waiting}
  void Notice() { OnNSScreensMayHaveChanged(); AskAboutKnownScreens(); }
  void Answer() { if (screen_questions_ && !screen_questions_->open.empty()) { auto next = screen_questions_->open.front(); screen_questions_->open.erase(screen_questions_->open.begin()); next(); } }
};
double Run(double until, double notice_every, double answer_every, double* last = nullptr) {
  base::now = 0;
  ScreenMac mac;
  mac.known_screens_.Learn(KeyForScreen(nil), kTruth);
  for (int step = 0; step <= until * 4; step++) {
    base::now = step / 4.0;
    if (step % int(notice_every * 4) == 0) mac.Notice();
    if (answer_every && step && step % int(answer_every * 4) == 0) mac.Answer();
    mac.screen_answer_timer_.Tick();
  }
  if (last) *last = mac.last_direct;
  return mac.first_direct;
}
int main() {
  double last = 0;
  const double never = Run(30, 100, 0), overtaken = Run(30, 0.5, 0.75), quick = Run(30, 9, 4), late = Run(60, 4, 13, &last);
  printf("%g %g %g %g %g", never, overtaken, quick, late, last);
}
`;

function run(source) {
  const scratch = mkdtempSync(join(tmpdir(), "ardia-known-screens-"));
  const binary = join(scratch, "screens");
  return new Promise((resolve, reject) => {
    const compile = execFile("clang++", ["-std=c++20", "-fobjc-arc", "-O2", "-x", "objective-c++", "-", "-framework", "Foundation", "-o", binary], { timeout: 60_000 }, (error) => {
      if (error) return reject(error);
      execFile(binary, { encoding: "utf8", timeout: 60_000 }, (failed, output) => (failed ? reject(failed) : resolve(output.split(" ").map(Number))));
    });
    compile.stdin.end(source);
  }).finally(() => rmSync(scratch, { recursive: true, force: true }));
}

const without = (from, to = "") => {
  assert.equal(screens.split(from).length, 2, from);
  return screens.replace(from, () => to);
};
const COUNTS = ["orders", "wrong at the end", "two questions at once", "endless questions", "right values spoiled by an answer", "wrong after giving up", "values of a screen that's gone", "still direct after an answer", "direct questions for known screens"];
const broken = {
  "another monitor under an old number, or a new name": [without(" || fresh.name != known.name"), "wrong at the end"],
  "a notice during a question": [without("      ask_again_ = true;\n"), "wrong at the end"],
  "a changed value": [without("      changed |= !NSEqualRects", "      changed |= false && !NSEqualRects"), "wrong at the end"],
  "an answer that makes no sense": [without("!fresh.Plausible(answer.key)", "false"), "right values spoiled by an answer"],
  "dropping an answer that a newer change has overtaken": [without("      return {.changed = false, .ask_again = true};\n    }\n", "      again = true;\n    }\n").replace("    asking_ = false;\n    if", "    bool again = false;\n    asking_ = false;\n    if").replace("{.changed = changed, .ask_again = false}", "{.changed = changed, .ask_again = again}"), "right values spoiled by an answer"],
  "one question at a time": [without("    if (asking_) {\n      ask_again_ = true;\n      return false;\n    }\n"), "two questions at once"],
  "no answer for too long": [without("    overdue_ = asking_;\n", "    overdue_ = false;\n"), "wrong after giving up"],
  "back to the worker after a late answer": [without("    overdue_ = false;\n    bool changed", "    bool changed"), "still direct after an answer"],
  "forgetting a screen that's gone": [without("    entries_ = std::move(kept);\n"), "values of a screen that's gone"],
  "known screens at all": [without("if (!enabled_ || overdue_) {", "if (true) {"), "direct questions for known screens"],
};

test("every order of up to five screen events ends with the right values and never asks twice at once or on the main thread for a known screen", { skip: process.platform !== "darwin" }, async () => {
  const [good, ...bad] = await Promise.all([run(program(screens)), ...Object.values(broken).map(([changed]) => run(program(changed)))]);
  assert.deepEqual(good, [9 ** 5, 0, 0, 0, 0, 0, 0, 0, 0], COUNTS.join(", "));
  Object.entries(broken).forEach(([protection, [, count]], index) => assert.ok(bad[index][COUNTS.indexOf(count)] > 0, `without "${protection}" there would be ${count}`));
});

test("ten seconds without an answer that counts, and macOS is asked directly", { skip: process.platform !== "darwin" }, async () => {
  const changed = (from, to = "") => {
    assert.equal(waiting.split(from).length, 2, from);
    return run(clock(waiting.replace(from, () => to)));
  };
  const [good, unlimited, restarted, carried] = await Promise.all([
    run(clock(waiting)),
    changed("    if (known_screens_.GiveUpWaiting()) {\n", "    if (false) {\n"),
    changed("if (!screen_answer_timer_.IsRunning()) {", "if (true) {"),
    changed("    screen_answer_timer_.Stop();\n"),
  ]);
  assert.deepEqual(good.slice(0, 4), [10, 10, -1, 10], "first direct question at: no answer at all, every answer overtaken by a change, answers after 3 or 4 s, answers after 13 s");
  assert.equal(unlimited[0], -1, "without the limit it would never ask directly");
  assert.notEqual(restarted[1], 10, "a repeated question must not restart the limit");
  assert.notDeepEqual(carried.slice(0, 4), good.slice(0, 4), "an answer must end the limit");
});

test("the questions that block the main thread from a worker never reach it", () => {
  const worker = added.match(/ScreenDetails AskAboutScreen[^]+?(?=\nScreenDetails DetailsForScreen)/)[0];
  assert.doesNotMatch(worker, /CGDisplayCopyDisplayMode|CGDisplayUsesForceToGray/);
  assert.doesNotMatch(added.match(/struct ScreenKey[^]+?\n\};/)[0] + added.match(/ScreenKey KeyForScreen[^]+?\n\}/)[0], /visibleFrame|CGDisplay\w+\(|minimumRefresh|localizedName/, "recognising a screen never asks the window server");
});
