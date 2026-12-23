#!/bin/bash
mkdir -p target/display-out
clang -fobjc-arc -framework AppKit -framework QuartzCore -framework CoreGraphics probe-14626/wide_probe.m -o /tmp/wide_probe || exit 1
/tmp/wide_probe > target/display-out/wide.log 2>&1; echo "probe exit $?" | tee -a target/display-out/wide.log; grep -E "INVALID|STRANDED|SUMMARY|virtual|screens=|on second" target/display-out/wide.log; true
