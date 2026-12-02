package main

import _ "embed"

// trayIcon 是托盘与安装包共用的图标，由 scripts/make-tray-icon.js 生成。
// Windows 上用 ICO（LoadImage 直接认），不能换成 PNG。
//
//go:embed assets/tray.ico
var trayIcon []byte
