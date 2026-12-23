import assert from "node:assert/strict";
import { test } from "node:test";
import { production, read, rustFns } from "../../../scripts/lib/gpui-source.mjs";

test("Wayland attach starts without wl_seat so headless or late-input compositors can still open windows (#14821)", () => {
  const attach = rustFns(production(read("third_party/gpui/gpui_linux/src/linux/wayland/client.rs"))).find((item) => item.name === "attach")?.body ?? "";
  assert.doesNotMatch(attach, /seats\s*\.\s*current\(\)[^;]*\?/, "WaylandConnection::attach must not fail when no wl_seat is advertised yet (#14821)");
  assert.match(attach, /CurrentSeat::new\(seat\.clone\(\)\)/);
  assert.match(attach, /seat_selection_devices\([^;]*seat\.as_ref\(\)/);
});
