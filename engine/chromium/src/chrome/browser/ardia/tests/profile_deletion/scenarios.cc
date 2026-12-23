#include <cstdio>
#include <string>
#include <type_traits>

#include "chrome/browser/ardia/ac_profile_deletion.h"
#include "fake_chromium.h"

void ac_profile_data_delete(ardia::ArgsCall& call);

struct NamesFolders : ardia::ProfileDeletionHost {
  std::optional<std::string> FolderOnDisk(std::string_view app_folder) override {
    return std::string(app_folder);
  }
};
struct ReleasesProfiles : ardia::ProfileDeletionHost {
  void ReleaseProfile(Profile*) override {}
};
struct Host : NamesFolders {
  void ReleaseProfile(Profile*) override { std::puts("released"); }
};
static_assert(std::is_abstract_v<NamesFolders> && std::is_abstract_v<ReleasesProfiles>);
static_assert(!std::is_default_constructible_v<ardia::ProfileDeletionParts>);

int main(int argc, char** argv) {
  const base::FilePath data(argv[1]);
  const std::string step = argv[2];
  const base::FilePath folder(argc > 3 ? argv[3] : "");
  const base::FilePath path = data.Append(folder);
  PrefService state(data.value() + "/Local State");
  ProfileManager manager(data, &state);
  BrowserProcess process{&state, &manager};
  g_browser_process = &process;

  ardia::ProfileDeletionParts parts(step == "hostless" ? nullptr : std::make_unique<Host>());
  manager.added = [&parts](Profile* profile) { parts.PostProfileInit(profile, false); };
  parts.PreProfileInit();
  manager.GetDeleteProfileHelper().CleanUpDeletedProfiles();

  auto load = [&path](const char* when) {
    ardia::LoadProfileUnlessDeleted(path, [when](Profile* profile) {
      std::printf("%s %s\n", when, profile ? "loaded" : "kept shut");
    });
  };
  if (step == "launch" && !folder.empty()) {
    load("early");
    fake::RunUntilIdle();
    load("late");
  }
  if (step == "restarted") {
    fake::RunUntil(3);
  }
  if (step == "loaded") {
    manager.Load(path);
  }
  auto close_last_window = [&manager](const base::FilePath& closing) {
    { auto window = ScopedProfileKeepAlive::TryAcquire(manager.GetProfileByPath(closing), ProfileKeepAliveOrigin::kBrowserWindow); }
    fake::RunUntilIdle();
  };
  auto say = [&manager](const base::FilePath& asked) {
    std::printf("%s %s\n", asked.BaseName().value().c_str(), manager.GetProfileByPath(asked) ? "loaded" : "unloaded");
  };
  if (step == "windows" || step == "idle" || step == "started" || step == "private") {
    parts.PostProfileInit(manager.Load(path), true);
  }
  if (step == "private") {
    ardia::ReleaseProfileHold(manager.GetProfileByPath(path));
    say(path);
    return 0;
  }
  if (step == "started") {
    close_last_window(path);
    say(path);
  }
  if (step == "windows") {
    std::vector<base::FilePath> opened{path};
    for (int i = 4; i < argc; ++i) {
      opened.push_back(data.Append(base::FilePath(argv[i])));
      ardia::LoadProfileUnlessDeleted(opened.back(), [](Profile*) {});
      fake::RunUntilIdle();
    }
    for (const base::FilePath& each : opened) {
      close_last_window(each);
      say(each);
    }
    parts.PostMainMessageLoopRun();
    fake::RunUntilIdle();
    std::puts("quit");
    for (const base::FilePath& each : opened) {
      say(each);
    }
    return 0;
  }
  if (step == "idle") {
    close_last_window(path);
    say(path);
    ardia::ReleaseProfileHold(manager.GetProfileByPath(path));
    say(path);
    fake::RunUntilIdle();
    say(path);
    load("again");
    fake::RunUntilIdle();
    close_last_window(path);
    say(path);
    return 0;
  }
  if (step == "loading") {
    load("early");
  }
  if (step == "each") {
    for (int i = 3; i < argc; ++i) {
      ardia::ArgsCall call{argv[i]};
      ac_profile_data_delete(call);
      fake::RunUntilIdle();
    }
  } else if (step != "launch") {
    ardia::ArgsCall call{folder.value()};
    ac_profile_data_delete(call);
    if (step == "again") {
      fake::RunUntil(1);
      ac_profile_data_delete(call);
      fake::RunUntil(1.9);
      std::puts(base::PathExists(path) ? "untouched" : "removed before saving");
      fake::RunUntilIdle();
      ac_profile_data_delete(call);
    }
    fake::RunUntilIdle();
    load("after");
  }
  fake::RunUntilIdle();
  parts.PostMainMessageLoopRun();
  state.Write();
  return 0;
}
