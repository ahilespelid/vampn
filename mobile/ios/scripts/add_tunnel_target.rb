#!/usr/bin/env ruby
# frozen_string_literal: true

# Добавляет в ios/vampn.xcodeproj встроенный туннель AmneziaWG:
#   - таргет-расширение VampnTunnel (Packet Tunnel Provider, com.vampn.network-extension);
#   - сборку Go-моста libwg-go.a (amneziawg-go) отдельным этапом перед компиляцией расширения;
#   - модуль NativeVampnTunnel и entitlements в приложении, встраивание расширения в vampn.app.
# Скрипт можно запускать повторно: если таргет уже есть, ничего не меняется.
#
#   cd mobile/ios && bundle exec ruby scripts/add_tunnel_target.rb

# pbxproj хранится в UTF-8; без этого Ruby в окружении с LANG=C не может прочитать проект с русским текстом
Encoding.default_external = Encoding::UTF_8
Encoding.default_internal = Encoding::UTF_8

require 'xcodeproj'

IOS_DIR = File.expand_path('..', __dir__)
APP = 'vampn'
EXT = 'VampnTunnel'
EXT_BUNDLE_ID = 'com.vampn.network-extension'
SKIP_DIRS = %w[WireGuardKitGo].freeze # исходники Go в навигатор Xcode не добавляем: они собираются make

project = Xcodeproj::Project.open(File.join(IOS_DIR, 'vampn.xcodeproj'))
app = project.targets.find { |t| t.name == APP } or abort("нет таргета #{APP}")

if project.targets.any? { |t| t.name == EXT }
  puts "#{EXT} уже добавлен, ничего не меняю"
  exit 0
end

# ---------- приложение: модуль туннеля, entitlements, системный фреймворк ----------
app_group = project.main_group['vampn'] or abort('нет группы vampn')
app_group.new_reference('vampn/NativeVampnTunnel.h')
tunnel_mm = app_group.new_reference('vampn/NativeVampnTunnel.mm')
app_group.new_reference('vampn/vampn.entitlements')
app.source_build_phase.add_file_reference(tunnel_mm)
app.add_system_framework('NetworkExtension')
app.build_configurations.each do |config|
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = 'vampn/vampn.entitlements'
end
app_settings = app.build_configurations.first.build_settings
marketing = app_settings['MARKETING_VERSION'] || '1.0'
build = app_settings['CURRENT_PROJECT_VERSION'] || '1'

# ---------- расширение ----------
ext = project.new_target(:app_extension, EXT, :ios, '15.1', project.products_group, :swift)
ext_group = project.main_group.new_group(EXT, EXT)
compile = []

mirror = lambda do |group, dir|
  Dir.children(dir).sort.each do |entry|
    next if entry.start_with?('.')

    path = File.join(dir, entry)
    if File.directory?(path)
      next if SKIP_DIRS.include?(entry)

      mirror.call(group.new_group(entry, entry), path)
    else
      ref = group.new_reference(entry)
      compile << ref if %w[.swift .c].include?(File.extname(entry))
    end
  end
end
mirror.call(ext_group, File.join(IOS_DIR, EXT))
ext_group.new_group('WireGuardKitGo-wireguard.h', 'Vendor/WireGuardKitGo').new_reference('wireguard.h')
ext.add_file_references(compile)
ext.add_system_framework('NetworkExtension')

ext_settings = {
  'PRODUCT_BUNDLE_IDENTIFIER' => EXT_BUNDLE_ID,
  'PRODUCT_NAME' => '$(TARGET_NAME)',
  'INFOPLIST_FILE' => "#{EXT}/Info.plist",
  'CODE_SIGN_ENTITLEMENTS' => "#{EXT}/#{EXT}.entitlements",
  'SWIFT_VERSION' => '5.0',
  'SWIFT_OBJC_BRIDGING_HEADER' => "#{EXT}/#{EXT}-Bridging-Header.h",
  'IPHONEOS_DEPLOYMENT_TARGET' => '15.1',
  'TARGETED_DEVICE_FAMILY' => '1,2',
  'SKIP_INSTALL' => 'YES',
  'CLANG_ENABLE_MODULES' => 'YES',
  'ENABLE_BITCODE' => 'NO',
  'ALWAYS_EMBED_SWIFT_STANDARD_LIBRARIES' => 'NO',
  # Этап со сборкой Go ходит в сеть и пишет в каталоги сборки: песочница скриптов Xcode ему мешает.
  'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO',
  'MARKETING_VERSION' => marketing,
  'CURRENT_PROJECT_VERSION' => build,
  'LIBRARY_SEARCH_PATHS' => ['$(inherited)', '$(CONFIGURATION_BUILD_DIR)'],
  'OTHER_LDFLAGS' => ['$(inherited)', '-lwg-go', '-lresolv'],
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
}
ext.build_configurations.each do |config|
  config.build_settings.merge!(ext_settings)
end

# Go-мост: libwg-go.a собирается make из Vendor/WireGuardKitGo перед компиляцией расширения.
bridge = ext.new_shell_script_build_phase('Build AmneziaWG Go bridge')
bridge.shell_script = <<~SH
  set -euo pipefail
  if [ "${PLATFORM_NAME}" != "iphoneos" ]; then
    echo "error: расширение VampnTunnel собирается только для устройства (iphoneos), сейчас ${PLATFORM_NAME}. Туннель в симуляторе не работает." >&2
    exit 1
  fi
  export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/local/go/bin"
  command -v go >/dev/null || { echo "error: не найден Go (нужна версия из Vendor/WireGuardKitGo/go.mod): brew install go" >&2; exit 1; }
  mkdir -p "${SRCROOT}/build"
  LOG="${SRCROOT}/build/go-bridge.log"
  { go version; echo "PLATFORM_NAME=${PLATFORM_NAME} ARCHS=${ARCHS}"; } 2>&1 | tee "$LOG"
  cd "${SRCROOT}/#{EXT}/Vendor/WireGuardKitGo"
  make build 2>&1 | tee -a "$LOG"
SH
bridge.output_paths = ['$(CONFIGURATION_BUILD_DIR)/libwg-go.a']
ext.build_phases.move_from(ext.build_phases.index(bridge), 0)

# ---------- встраивание расширения в приложение ----------
app.add_dependency(ext)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
embed_file = embed.add_file_reference(ext.product_reference, true)
embed_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
# сразу после «Resources»: позже, среди скриптов Pods и React Native, Xcode ловит циклы зависимостей
resources_index = app.build_phases.index { |p| p.is_a?(Xcodeproj::Project::Object::PBXResourcesBuildPhase) }
app.build_phases.move_from(app.build_phases.index(embed), resources_index + 1)

project.save
puts "#{EXT} добавлен: #{compile.size} файлов в компиляции, bundle id #{EXT_BUNDLE_ID}"
