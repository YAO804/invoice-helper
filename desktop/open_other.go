//go:build !windows

package main

import (
	"log"
	"os/exec"
	"runtime"
)

func openURL(url string) {
	command := "xdg-open"
	if runtime.GOOS == "darwin" {
		command = "open"
	}
	if err := exec.Command(command, url).Start(); err != nil {
		log.Printf("打开浏览器失败: %v", err)
	}
}

func openFolder(path string) {
	openURL(path)
}
