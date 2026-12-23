#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <objc/message.h>
static double t0; static double now(void){return CACurrentMediaTime()-t0;}
static NSString *step=@"start"; static int stranded=0,notes=0;
@interface W : NSObject <NSWindowDelegate>
@property NSWindow *w; @property int told; @property double since; @property BOOL reported; @property NSString *name;
@end
@implementation W
- (int)vis { return (self.w.occlusionState & NSWindowOcclusionStateVisible)?1:0; }
- (void)windowDidChangeOcclusionState:(NSNotification*)n { self.told=[self vis]; notes++; printf("%.2f [%s] %s note visible=%d\n",now(),step.UTF8String,self.name.UTF8String,self.told); }
- (void)check { int v=[self vis]; if(v!=self.told){ if(!self.since)self.since=now(); else if(!self.reported&&now()-self.since>0.5){stranded++;self.reported=YES;printf("%.2f [%s] %s STRANDED visible=%d told=%d isVisible=%d\n",now(),step.UTF8String,self.name.UTF8String,v,self.told,self.w.isVisible);} } else {self.since=0;self.reported=NO;} }
@end
static void spin(double s){ NSDate*end=[NSDate dateWithTimeIntervalSinceNow:s]; while(end.timeIntervalSinceNow>0){ @autoreleasepool{ NSEvent*e=[NSApp nextEventMatchingMask:NSEventMaskAny untilDate:end inMode:NSDefaultRunLoopMode dequeue:YES]; if(e)[NSApp sendEvent:e]; } } }
static W* make(NSString*name,NSRect r){ W*d=[W new]; d.name=name; d.w=[[NSWindow alloc] initWithContentRect:r styleMask:15 backing:NSBackingStoreBuffered defer:NO]; d.w.releasedWhenClosed=NO; d.w.delegate=d; [d.w orderFrontRegardless]; d.told=0; return d; }
static void sh(NSString*c){ NSTask*t=[NSTask new]; t.launchPath=@"/bin/bash"; t.arguments=@[@"-c",c]; [t launch]; }
static id addDisplay(void){ Class D=NSClassFromString(@"CGVirtualDisplayDescriptor"),V=NSClassFromString(@"CGVirtualDisplay"),S=NSClassFromString(@"CGVirtualDisplaySettings"),M=NSClassFromString(@"CGVirtualDisplayMode"); if(!D||!V){printf("no virtual display class\n");return nil;}
  id d=[D new]; [d setValue:@"probe" forKey:@"name"]; [d setValue:@1920 forKey:@"maxPixelsWide"]; [d setValue:@1080 forKey:@"maxPixelsHigh"]; [d setValue:[NSValue valueWithSize:NSMakeSize(500,300)] forKey:@"sizeInMillimeters"]; [d setValue:@0x1234 forKey:@"productID"]; [d setValue:@0x3456 forKey:@"vendorID"]; [d setValue:@1 forKey:@"serialNum"]; [d setValue:dispatch_get_main_queue() forKey:@"queue"];
  id v=((id(*)(id,SEL,id))objc_msgSend)([V alloc],sel_registerName("initWithDescriptor:"),d); if(!v){printf("virtual display refused\n");return nil;}
  id m=((id(*)(id,SEL,unsigned,unsigned,double))objc_msgSend)([M alloc],sel_registerName("initWithWidth:height:refreshRate:"),1920,1080,60.0);
  id s=[S new]; [s setValue:@[m] forKey:@"modes"]; BOOL ok=((BOOL(*)(id,SEL,id))objc_msgSend)(v,sel_registerName("applySettings:"),s); printf("virtual display made, settings applied=%d\n",ok); return v; }
int main(void){@autoreleasepool{ t0=CACurrentMediaTime(); setvbuf(stdout,0,_IOLBF,0); [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular]; [NSApp finishLaunching];
  W*a=make(@"main",NSMakeRect(80,120,600,400)); NSArray*all=@[a]; [NSTimer scheduledTimerWithTimeInterval:0.02 repeats:YES block:^(NSTimer*t){ for(W*w in all)[w check]; }]; spin(1.5);
  if(!notes||![a vis]){printf("INVALID window never became visible notes=%d\n",notes);return 3;}
  for(int i=0;i<4;i++){
    step=@"minimize"; [a.w miniaturize:nil]; spin(1.5); step=@"deminiaturize"; [a.w deminiaturize:nil]; spin(1.5);
    step=@"order out"; [a.w orderOut:nil]; spin(0.8); step=@"order front"; [a.w orderFrontRegardless]; spin(0.8);
    step=@"app hide"; [NSApp hide:nil]; spin(1); step=@"app unhide"; [NSApp unhideWithoutActivation]; [a.w orderFrontRegardless]; spin(1);
    step=@"covered"; NSWindow*c=[[NSWindow alloc] initWithContentRect:NSScreen.mainScreen.frame styleMask:0 backing:2 defer:NO]; c.releasedWhenClosed=NO; c.level=25; c.backgroundColor=NSColor.redColor; [c orderFrontRegardless]; spin(1.2); step=@"uncovered"; [c orderOut:nil]; spin(1);
    step=@"covered, display off"; [c orderFrontRegardless]; spin(0.8); sh(@"pmset displaysleepnow"); spin(3); step=@"display on, uncovered"; [c orderOut:nil]; sh(@"caffeinate -u -t 1"); spin(3);
    step=@"main thread busy over wake"; sh(@"pmset displaysleepnow; sleep 2; caffeinate -u -t 1"); spin(1); [NSThread sleepForTimeInterval:4]; spin(2);
  }
  for(int i=0;i<4;i++){ step=@"add display"; id v=addDisplay(); spin(2); if(!v||NSScreen.screens.count<2){printf("no virtual display (screens=%lu)\n",(unsigned long)NSScreen.screens.count);break;}
    NSScreen*s=NSScreen.screens.lastObject; step=@"window on second display"; [a.w setFrameOrigin:NSMakePoint(s.frame.origin.x+50,s.frame.origin.y+50)]; spin(1.5); printf("on second=%d\n",a.w.screen==s);
    step=@"second display removed asleep"; sh(@"pmset displaysleepnow"); spin(2.5); v=nil; spin(1.5); step=@"wake on first display"; sh(@"caffeinate -u -t 1"); spin(3); printf("screens=%lu window screen=%s visible=%d told=%d\n",(unsigned long)NSScreen.screens.count,a.w.screen.localizedName.UTF8String,[a vis],a.told); }
  step=@"long display off"; sh(@"pmset displaysleepnow; sleep 60; caffeinate -u -t 1"); spin(66);
  printf("SUMMARY notes=%d stranded=%d visible=%d told=%d\n",notes,stranded,[a vis],a.told); } return 0; }
