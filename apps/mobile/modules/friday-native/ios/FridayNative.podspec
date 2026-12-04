Pod::Spec.new do |s|
  s.name = 'FridayNative'
  s.version = '1.0.0'
  s.summary = 'Native launch args, App Group bridge, and echo-safe Gemini Live voice audio for Friday.'
  s.author = 'Friday'
  s.homepage = 'https://friday.vastveit.dev'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AVFoundation', 'Security'
end
