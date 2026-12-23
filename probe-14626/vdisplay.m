#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <objc/message.h>
static id addDisplay(void){ Class D=NSClassFromString(@"CGVirtualDisplayDescriptor"),V=NSClassFromString(@"CGVirtualDisplay"),S=NSClassFromString(@"CGVirtualDisplaySettings"),M=NSClassFromString(@"CGVirtualDisplayMode"); if(!D||!V){printf("no virtual display class\n");return nil;}
  id d=[D new]; [d setValue:@"probe" forKey:@"name"]; [d setValue:@1920 forKey:@"maxPixelsWide"]; [d setValue:@1080 forKey:@"maxPixelsHigh"]; [d setValue:[NSValue valueWithSize:NSMakeSize(500,300)] forKey:@"sizeInMillimeters"]; [d setValue:@0x1234 forKey:@"productID"]; [d setValue:@0x3456 forKey:@"vendorID"]; [d setValue:@1 forKey:@"serialNum"]; [d setValue:dispatch_get_main_queue() forKey:@"queue"];
  id v=((id(*)(id,SEL,id))objc_msgSend)([V alloc],sel_registerName("initWithDescriptor:"),d); if(!v){printf("virtual display refused\n");return nil;}
  id m=((id(*)(id,SEL,unsigned,unsigned,double))objc_msgSend)([M alloc],sel_registerName("initWithWidth:height:refreshRate:"),1920,1080,60.0);
  id s=[S new]; [s setValue:@[m] forKey:@"modes"]; BOOL ok=((BOOL(*)(id,SEL,id))objc_msgSend)(v,sel_registerName("applySettings:"),s); printf("virtual display made, settings applied=%d\n",ok); return v; }
int main(void){@autoreleasepool{ id v=addDisplay(); fflush(stdout); if(!v)return 1; dispatch_async(dispatch_get_global_queue(0,0),^{ char c; while(read(0,&c,1)>0){} exit(0); }); dispatch_main(); } }
