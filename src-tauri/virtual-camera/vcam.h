// Shared by the virtual-camera media source DLL and its host executable.
#pragma once

#include <windows.h>

#include <cstddef>

// {0D0B7E2A-47C4-4C8D-9F3C-6F7281C2A641}
DEFINE_GUID(CLSID_TeamsBackgroundsCamera, 0x0d0b7e2a, 0x47c4, 0x4c8d, 0x9f,
            0x3c, 0x6f, 0x72, 0x81, 0xc2, 0xa6, 0x41);

#define TEAMS_BACKGROUNDS_CAMERA_CLSID L"{0D0B7E2A-47C4-4C8D-9F3C-6F7281C2A641}"
#define TEAMS_BACKGROUNDS_CAMERA_NAME L"Teams Backgrounds Virtual Camera"
#define TEAMS_BACKGROUNDS_FRAME_MAPPING L"Global\\TeamsBackgroundsFrameV1"

constexpr unsigned kFrameWidth = 640;
constexpr unsigned kFrameHeight = 360;
constexpr unsigned kFrameFps = 30;
constexpr size_t kFrameBytes = size_t(kFrameWidth) * kFrameHeight * 4;

struct SharedFrame {
  volatile LONG sequence;
  BYTE pixels[kFrameBytes];
};
