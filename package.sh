#!/bin/sh
# Requiere webOS CLI: npm i -g @webos-tools/cli
cd "$(dirname "$0")" && ares-package app -o dist
