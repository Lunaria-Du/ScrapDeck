#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Compile le connecteur (DLL Windows) depuis Linux avec MinGW.
# Paquet nécessaire : g++-mingw-w64-x86-64 (Debian/Ubuntu) ou mingw64-gcc-c++ (Fedora).
set -e
cd "$(dirname "$0")"
mkdir -p build
x86_64-w64-mingw32-g++ -O2 -std=c++17 -Wall -shared -static -s \
    -o build/ScrapDeck.dll src/scrapdeck.cpp -lws2_32 -luser32
echo "Built build/ScrapDeck.dll"
