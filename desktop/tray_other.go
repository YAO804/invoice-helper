//go:build !windows

package main

import (
	"log"
	"os"
	"os/signal"
	"syscall"
)

// runTray 在非 Windows 平台没有托盘，退化成"Ctrl+C 退出"。
// 保留这条路径是为了 desktop 在 Linux/macOS 上仍然能 go build / go test。
func runTray(*app) {
	log.Printf("当前平台没有托盘，按 Ctrl+C 退出")
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	<-signals
}
