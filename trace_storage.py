import time

import lldb

ENGINE = "Chromium Framework"
MARKS = {
    0x83df6c4: "Chromium unloads a profile",
    0x3103e44: "a hold is given back",
    0x468061c: "a window closes",
    0x467b4c0: "a window goes away",
}
NAMES = {}


def where(target, frame):
    address = frame.GetPCAddress()
    module = address.GetModule().GetFileSpec().GetFilename() or "?"
    if module == ENGINE:
        return "ENGINE+0x%x" % address.GetFileAddress()
    return "%s %s" % (module, (frame.GetFunctionName() or "?")[:110])


def show(frame, location, extra, internal):
    thread = frame.GetThread()
    target = thread.GetProcess().GetTarget()
    print("#### %.3f %s (thread %s)" % (time.time(), NAMES[location.GetBreakpoint().GetID()], thread.GetName() or thread.GetIndexID()), flush=True)
    for i in range(min(thread.GetNumFrames(), 45)):
        print("  %2d %s" % (i, where(target, thread.GetFrameAtIndex(i))), flush=True)
    return False


def loaded(frame, location, extra, internal):
    target = frame.GetThread().GetProcess().GetTarget()
    location.GetBreakpoint().SetEnabled(False)
    for module in target.module_iter():
        if module.GetFileSpec().GetFilename() != ENGINE:
            continue
        for offset, meaning in MARKS.items():
            stop = target.BreakpointCreateByAddress(module.ResolveFileAddress(offset).GetLoadAddress(target))
            stop.SetScriptCallbackFunction("trace_storage.show")
            NAMES[stop.GetID()] = meaning
        print("## engine loaded, %d marks set" % len(NAMES), flush=True)
    return False


def opening(frame, location, extra, internal):
    process = frame.GetThread().GetProcess()
    path = process.ReadCStringFromMemory(frame.FindRegister("x0").GetValueAsUnsigned(), 1024, lldb.SBError()) or ""
    if path.endswith("/" + ENGINE):
        back = process.GetTarget().BreakpointCreateByAddress(frame.GetThread().GetFrameAtIndex(1).GetPC())
        back.SetScriptCallbackFunction("trace_storage.loaded")
        location.GetBreakpoint().SetEnabled(False)
        print("## the app opens the engine", flush=True)
    return False


def __lldb_init_module(debugger, internal):
    watch = debugger.GetSelectedTarget().BreakpointCreateByName("dlopen")
    watch.SetScriptCallbackFunction("trace_storage.opening")
    print("## watching", flush=True)
