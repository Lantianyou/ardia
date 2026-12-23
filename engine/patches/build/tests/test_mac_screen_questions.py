import os
from pathlib import Path
import subprocess
import tempfile
import unittest

PATCH = Path(__file__).resolve().parents[2] / 'chromium-mac-screen-questions-off-main.patch'
WINDOW_SERVER_QUESTIONS = (
    'visibleFrame',
    'minimumRefreshInterval',
    'maximumFramesPerSecond',
    'localizedName',
    'CGDisplayUsesForceToGray(',
    'CGDisplayRotation(',
    'CGDisplayIsBuiltin(',
)

STUBS = r'''
#include <algorithm>
#include <cassert>
#include <cstddef>
#include <functional>
#include <optional>
#include <utility>
#include <vector>

struct NSScreen { int id; int shape; };
struct ScreenFacts { int id; int shape; };
struct ScreenAnswers { int value; };
struct ScreenQuestion { NSScreen* screen; ScreenFacts facts; };

struct World {
  NSScreen screen{1, 0};
  bool attached = true;
  bool on_worker = false;
  int value = 0;
  int direct_questions = 0;
  int differences = 0;
  std::optional<std::function<std::function<void()>()>> question;
};
static World* world;

static bool SameFacts(const ScreenFacts& a, const ScreenFacts& b) { return a.id == b.id && a.shape == b.shape; }
static bool SameAnswers(const ScreenAnswers& a, const ScreenAnswers& b) { return a.value == b.value; }
static ScreenFacts FactsOf(NSScreen* screen) { return {screen->id, screen->shape}; }
static ScreenAnswers AskWindowServer(NSScreen*, int) {
  if (!world->on_worker) ++world->direct_questions;
  return {world->value};
}
static std::vector<ScreenQuestion> QuestionsForCurrentScreens() {
  if (!world->attached) return {};
  return {{&world->screen, FactsOf(&world->screen)}};
}

namespace base {
struct RepeatingClosure {
  std::function<void()> run;
  void Run() const { run(); }
  explicit operator bool() const { return static_cast<bool>(run); }
};
template <typename T> struct NoDestructor {
  T value;
  T& operator*() { return value; }
};
struct MayBlock {};
enum class TaskPriority { USER_VISIBLE };
enum class TaskShutdownBehavior { CONTINUE_ON_SHUTDOWN };
struct Traits { MayBlock block; TaskPriority priority; TaskShutdownBehavior shutdown; };
template <typename T> T* Unretained(T* value) { return value; }
template <typename R, typename A> auto BindOnce(R (*run)(A), A argument) {
  return [run, argument] { return run(argument); };
}
template <typename T, typename A> auto BindOnce(void (T::*run)(A), T* self) {
  return [run, self](A argument) { (self->*run)(argument); };
}
struct ThreadPool {
  template <typename Ask, typename Reply> static void PostTaskAndReplyWithResult(int, Traits, Ask ask, Reply reply) {
    assert(!world->question);
    world->question = [ask, reply] {
      world->on_worker = true;
      auto answers = ask();
      world->on_worker = false;
      return std::function<void()>([answers, reply] { reply(answers); });
    };
  }
};
}
#define FROM_HERE 0
'''

WALK = r'''
static void Run(int order, int steps, bool shape_returns) {
  World w;
  world = &w;
  KnownScreens screens;
  int seen = screens.AnswersFor(&w.screen).value;
  assert(w.direct_questions == 1);
  screens.set_on_difference({[&] {
    ++w.differences;
    const int direct = w.direct_questions;
    const int now = screens.AnswersFor(&w.screen).value;
    assert(w.direct_questions == direct);
    assert(shape_returns ? now != seen : now > seen);
    seen = now;
  }});
  std::function<void()> reply;
  auto notice = [&](bool same_screen) {
    const int direct = w.direct_questions;
    seen = screens.AnswersFor(&w.screen).value;
    assert(w.direct_questions == direct + (same_screen ? 0 : 1));
    screens.AskAgain();
  };
  auto answer_leaves_the_window_server = [&] { if (w.question && !reply) reply = (*w.question)(); };
  auto answer_arrives = [&] {
    if (!reply) return;
    w.question.reset();
    std::exchange(reply, nullptr)();
  };
  for (; steps; --steps, order /= 5) {
    switch (order % 5) {
      case 0: ++w.value; notice(true); break;
      case 1: ++w.value; w.screen.shape = shape_returns ? !w.screen.shape : w.screen.shape + 1; notice(false); break;
      case 2: w.attached = !w.attached; ++w.value; if (w.attached) notice(true); else screens.AskAgain(); break;
      case 3: answer_leaves_the_window_server(); break;
      case 4: answer_arrives(); break;
    }
  }
  if (!w.attached) { w.attached = true; notice(true); }
  int rounds = 0;
  while (w.question) {
    assert(++rounds <= 2);
    answer_leaves_the_window_server();
    answer_arrives();
  }
  assert(seen == w.value);
  assert(screens.AnswersFor(&w.screen).value == w.value);
  const int differences = w.differences;
  screens.AskAgain();
  answer_leaves_the_window_server();
  answer_arrives();
  assert(w.differences == differences && !w.question);
}

static void OnlyTheLastScreensAreRemembered() {
  World w;
  world = &w;
  KnownScreens screens;
  for (int id = 1; id <= 17; ++id) {
    NSScreen screen{id, 0};
    screens.AnswersFor(&screen);
  }
  NSScreen newest{17, 0}, oldest{1, 0};
  screens.AnswersFor(&newest);
  assert(w.direct_questions == 17);
  screens.AnswersFor(&oldest);
  assert(w.direct_questions == 18);
}

int main() {
  for (int order = 0; order < 390625; ++order) {
    Run(order, 8, false);
    Run(order, 8, true);
  }
  OnlyTheLastScreensAreRemembered();
}
'''


def patched_lines():
    lines = PATCH.read_text().splitlines()
    return [line[1:] for line in lines[lines.index('--- a/ui/display/mac/screen_mac.mm') + 2:] if line[:1] in (' ', '+')]


def between(lines, start, end):
    first = lines.index(start)
    return lines[first:lines.index(end, first) + 1]


class MacScreenQuestionTests(unittest.TestCase):
    def test_every_order_of_notices_and_late_answers_ends_on_the_newest_answer_without_a_wait(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'screens.cc'
            source.write_text(STUBS + '\n'.join(between(patched_lines(), 'class KnownScreens {', '};')) + WALK)
            binary = Path(directory) / 'screens'
            subprocess.run([os.environ.get('CXX', 'c++'), '-std=c++20', '-O1', '-Wall', '-Werror', source, '-o', binary], check=True)
            subprocess.run([binary], check=True)

    def test_only_one_function_asks_the_window_server(self):
        lines = patched_lines()
        asking = between(lines, 'ScreenAnswers AskWindowServer(NSScreen* screen, CGDirectDisplayID id) {', '}')
        elsewhere = '\n'.join(lines).replace('\n'.join(asking), '')
        code = '\n'.join(line for line in elsewhere.splitlines() if not line.lstrip().startswith('//'))
        for question in WINDOW_SERVER_QUESTIONS:
            self.assertIn(question, '\n'.join(asking))
            self.assertNotIn(question, code)


if __name__ == '__main__':
    unittest.main()
