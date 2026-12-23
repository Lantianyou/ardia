#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <ApplicationServices/ApplicationServices.h>
#include <dlfcn.h>
#include <execinfo.h>
#include <pthread.h>
#include <stdatomic.h>
#include <unistd.h>
static _Atomic int delayMs = 0, armed = 0, inflight = 0;
static _Atomic double lastAsk = 0;
static NSMutableDictionary *counts;
static NSLock *lock;
static FILE *out;
static NSString *Caller(void) {
  void *pc[40]; int n = backtrace(pc, 40);
  for (int i = 1; i < n; i++) {
    Dl_info d; if (!dladdr(pc[i], &d) || !d.dli_fname) continue;
    NSString *f = [@(d.dli_fname) lastPathComponent];
    if ([f isEqual:@"probe.dylib"]) continue;
    if ([f hasPrefix:@"Chromium"] || [f.lowercaseString hasPrefix:@"ardia"] || [f hasPrefix:@"libardia"]) return f;
  }
  return @"macOS";
}
static void Ask(const char *what) {
  if (!atomic_load(&armed)) return;
  BOOL main = pthread_main_np();
  NSString *key = [NSString stringWithFormat:@"%@ | %@ | %s", main ? @"main" : @"worker", Caller(), what];
  [lock lock]; counts[key] = @([counts[key] intValue] + 1); [lock unlock];
  int ms = atomic_load(&delayMs);
  atomic_fetch_add(&inflight, 1);
  if (ms) usleep(ms * 1000);
  atomic_store(&lastAsk, CFAbsoluteTimeGetCurrent());
  atomic_fetch_sub(&inflight, 1);
}
#define INTERPOSE(type, name, args, call) static type Late_##name args { Ask(#name); return name call; } \
  __attribute__((used, section("__DATA,__interpose"))) static struct { const void *a, *b; } Interpose_##name = {(const void *)Late_##name, (const void *)name};
INTERPOSE(CGError, CGGetOnlineDisplayList, (uint32_t n, CGDirectDisplayID *d, uint32_t *c), (n, d, c))
INTERPOSE(CGDirectDisplayID, CGDisplayMirrorsDisplay, (CGDirectDisplayID d), (d))
INTERPOSE(double, CGDisplayRotation, (CGDirectDisplayID d), (d))
INTERPOSE(boolean_t, CGDisplayIsBuiltin, (CGDirectDisplayID d), (d))
static void NewWindow(void) {
  for (NSMenuItem *top in NSApp.mainMenu.itemArray) {
    NSMenu *menu = top.submenu; [menu.delegate respondsToSelector:@selector(menuNeedsUpdate:)] ? [menu.delegate menuNeedsUpdate:menu] : (void)0;
    for (NSInteger i = 0; i < menu.numberOfItems; i++) if ([[menu itemAtIndex:i].title isEqual:@"New Window"]) { [menu performActionForItemAtIndex:i]; return; }
  }
  fprintf(out, "   no New Window item\n");
}
#define HOOK(type, sel, tag) do { Method m = class_getInstanceMethod([NSScreen class], @selector(sel)); \
  type (*orig)(id, SEL) = (type(*)(id, SEL))method_getImplementation(m); \
  method_setImplementation(m, imp_implementationWithBlock(^type(id s) { Ask(tag); return orig(s, @selector(sel)); })); } while (0)
static double Now(void) { return CFAbsoluteTimeGetCurrent(); }
static void Round(int ms, NSString *label, BOOL window) {
  [lock lock]; [counts removeAllObjects]; [lock unlock];
  atomic_store(&delayMs, ms); atomic_store(&armed, 1);
  double t0 = Now(); __block double fired = 0; __block _Atomic int live = 1;
  dispatch_async(dispatch_get_main_queue(), ^{
    [NSNotificationCenter.defaultCenter postNotificationName:NSApplicationDidChangeScreenParametersNotification object:NSApp];
    fired = Now();
  });
  __block unsigned long before = 0, after = 0; __block double opened = 0;
  if (window) {
    usleep(300000);
    dispatch_async(dispatch_get_main_queue(), ^{ double a = Now(); before = NSApp.windows.count; NewWindow(); after = NSApp.windows.count; opened = Now() - a; });
  }
  double worst = 0, at = 0, limit = t0 + 90;
  atomic_store(&lastAsk, t0);
  while (Now() < limit && (atomic_load(&inflight) || Now() - atomic_load(&lastAsk) < 3)) {
    dispatch_semaphore_t s = dispatch_semaphore_create(0); double a = Now();
    dispatch_async(dispatch_get_main_queue(), ^{ dispatch_semaphore_signal(s); });
    dispatch_semaphore_wait(s, dispatch_time(DISPATCH_TIME_NOW, 90 * NSEC_PER_SEC));
    double w = Now() - a; if (w > worst) { worst = w; at = a - t0; }
    usleep(20000);
  }
  atomic_store(&armed, 0); atomic_store(&delayMs, 0);
  [lock lock]; NSDictionary *c = [counts copy]; [lock unlock];
  fprintf(out, "ROUND %s late_ms=%d longest_main_wait_s=%.3f started_at_s=%.1f took_s=%.1f screens=%lu\n", label.UTF8String, ms, worst, at, Now() - t0, (unsigned long)NSScreen.screens.count);
  for (NSString *k in [c.allKeys sortedArrayUsingSelector:@selector(compare:)]) fprintf(out, "   %3d  %s\n", [c[k] intValue], k.UTF8String);
  if (window) fprintf(out, "   new window: windows %lu -> %lu, main thread busy %.3f s\n", before, after, opened);
  fflush(out);
}
static void *Run(void *u) { @autoreleasepool {
  sleep(15);
  Round(0, @"on-time-1", NO); Round(0, @"on-time-2", NO);
  Round(500, @"half-s-late", NO); Round(1000, @"1s-late-1", NO); Round(1000, @"1s-late-2", NO);
  Round(3000, @"3s-late", NO); Round(0, @"on-time-after", NO);
  Round(0, @"window-on-time", YES); Round(1000, @"window-1s-late", YES);
  fprintf(out, "END\n"); fflush(out);
} return NULL; }
__attribute__((constructor)) static void Init(void) {
  const char *log = getenv("PROBE_LOG");
  NSString *exe = NSProcessInfo.processInfo.arguments.firstObject;
  if (!log || [exe containsString:@"Helper"]) return;
  counts = [NSMutableDictionary new]; lock = [NSLock new]; out = fopen(log, "a");
  HOOK(NSRect, visibleFrame, "visibleFrame");
  HOOK(NSTimeInterval, minimumRefreshInterval, "minimumRefreshInterval");
  HOOK(NSInteger, maximumFramesPerSecond, "maximumFramesPerSecond");
  HOOK(NSString *, localizedName, "localizedName");
  fprintf(out, "START pid=%d\n", getpid()); fflush(out);
  pthread_t t; pthread_create(&t, NULL, Run, NULL);
}
