#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
static double t0; static double now(void){return CACurrentMediaTime()-t0;}
@interface D : NSObject <NSApplicationDelegate, NSWindowDelegate>
@property NSWindow *w; @property int told; @property int notes; @property double staleSince; @property int strands; @property BOOL reported; @property int asleepSamples; @property BOOL wasAsleep; @property int last;
@end
@implementation D
- (int)visible { return (self.w.occlusionState & NSWindowOcclusionStateVisible) ? 1 : 0; }
- (void)windowDidChangeOcclusionState:(NSNotification*)n { self.told=[self visible]; self.notes++; printf("%.3f note visible=%d screen=%d asleep=%d\n",now(),self.told,self.w.screen!=nil,CGDisplayIsAsleep(CGMainDisplayID())); }
- (void)applicationDidFinishLaunching:(NSNotification*)n {
  self.w=[[NSWindow alloc] initWithContentRect:NSMakeRect(100,100,700,500) styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
  self.w.delegate=self; self.told=-1; self.last=-1; [self.w orderFrontRegardless];
  [NSTimer scheduledTimerWithTimeInterval:0.02 repeats:YES block:^(NSTimer*t){
    int v=[self visible]; BOOL a=CGDisplayIsAsleep(CGMainDisplayID());
    if(a!=self.wasAsleep){printf("%.3f display asleep=%d occlusion=%d\n",now(),a,v);self.wasAsleep=a;}
    if(a)self.asleepSamples++;
    if(v!=self.last){printf("%.3f poll visible=%d told=%d\n",now(),v,self.told);self.last=v;}
    if(self.told>=0 && v!=self.told){ if(self.staleSince==0)self.staleSince=now(); else if(!self.reported && now()-self.staleSince>1.0){self.strands++;self.reported=YES;printf("%.3f STRANDED visible=%d told=%d\n",now(),v,self.told);} }
    else {self.staleSince=0;self.reported=NO;}
    fflush(stdout);
  }];
  double secs=[NSProcessInfo.processInfo.arguments[1] doubleValue];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,secs*NSEC_PER_SEC),dispatch_get_main_queue(),^{printf("SUMMARY notes=%d asleepSamples=%d stranded=%d finalVisible=%d told=%d\n",self.notes,self.asleepSamples,self.strands,[self visible],self.told);fflush(stdout);exit(0);});
}
@end
int main(void){@autoreleasepool{t0=CACurrentMediaTime();NSApplication*a=NSApplication.sharedApplication;D*d=[D new];a.delegate=d;[a setActivationPolicy:NSApplicationActivationPolicyAccessory];[a run];}}
