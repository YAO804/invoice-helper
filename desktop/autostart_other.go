//go:build !windows

package main

import "errors"

var errAutostartUnsupported = errors.New("当前平台不支持开机自启")

func enableAutostart(string) error { return errAutostartUnsupported }

func disableAutostart() error { return errAutostartUnsupported }

func autostartEnabled() bool { return false }
