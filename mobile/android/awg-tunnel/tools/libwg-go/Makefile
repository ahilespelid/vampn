# SPDX-License-Identifier: Apache-2.0
#
# Copyright © 2017-2023 WireGuard LLC. All Rights Reserved.
#
# Отличия от upstream (amnezia-vpn/amneziawg-android): Go берётся из PATH (версия из go.mod, в CI - actions/setup-go),
# а не скачивается; патч рантайма накладывается на копию GOROOT; путь сокета UAPI задан для модуля amneziawg-go/v3.

BUILDDIR ?= $(CURDIR)/build
DESTDIR ?= $(CURDIR)/out

NDK_GO_ARCH_MAP_x86 := 386
NDK_GO_ARCH_MAP_x86_64 := amd64
NDK_GO_ARCH_MAP_arm := arm
NDK_GO_ARCH_MAP_arm64 := arm64

comma := ,
CLANG_FLAGS := --target=$(TARGET) --sysroot=$(SYSROOT)
export CGO_CFLAGS := $(CLANG_FLAGS) $(subst -mthumb,-marm,$(CFLAGS))
export CGO_LDFLAGS := $(CLANG_FLAGS) $(patsubst -Wl$(comma)--build-id=%,-Wl$(comma)--build-id=none,$(LDFLAGS)) -Wl,-soname=libwg-go.so
export GOARCH := $(NDK_GO_ARCH_MAP_$(ANDROID_ARCH_NAME))
export GOOS := android
export CGO_ENABLED := 1
export GOTOOLCHAIN := local

REAL_GOROOT := $(shell go env GOROOT 2>/dev/null)
GOROOT_COPY := $(BUILDDIR)/goroot

default: $(DESTDIR)/libwg-go.so

# Копия Go с патчем: таймеры WireGuard считают и время сна телефона (CLOCK_BOOTTIME), как в upstream.
$(GOROOT_COPY)/.prepared:
	@[ -n "$(REAL_GOROOT)" ] || { echo "error: не найден Go (нужна версия из go.mod); в CI его ставит actions/setup-go" >&2; exit 1; }
	mkdir -p "$(BUILDDIR)"
	flock "$(BUILDDIR)/goroot.lock" -c ' \
	[ -f "$@" ] && exit 0; \
	rm -rf "$(GOROOT_COPY)" && mkdir -p "$(GOROOT_COPY)" && \
	cp -a "$(REAL_GOROOT)/." "$(GOROOT_COPY)/" && \
	patch -p1 -f -N -r- -d "$(GOROOT_COPY)" < goruntime-boottime-over-monotonic.diff && \
	touch "$@"'

$(DESTDIR)/libwg-go.so: export GOROOT := $(GOROOT_COPY)
$(DESTDIR)/libwg-go.so: export PATH := $(GOROOT_COPY)/bin:$(PATH)
$(DESTDIR)/libwg-go.so: $(GOROOT_COPY)/.prepared go.mod go.sum $(wildcard *.go *.c *.h)
	go version
	go build -tags linux -ldflags="-X github.com/amnezia-vpn/amneziawg-go/v3/ipc.socketDirectory=/data/data/$(ANDROID_PACKAGE_NAME)/cache/amneziawg -buildid=" -v -trimpath -buildvcs=false -o "$@" -buildmode c-shared

.DELETE_ON_ERROR:
