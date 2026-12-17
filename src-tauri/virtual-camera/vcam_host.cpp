// Starts the Teams Backgrounds Media Foundation virtual camera and keeps its
// session lifetime alive until the desktop app signals the stop event.
//
// Adapted from Microsoft's VirtualCamera sample, commit
// c1bd9e099f15c2ecf735216c7dd065cdb02a803f of
// https://github.com/microsoft/Windows-Camera, Samples/VirtualCamera.
// Copyright (C) Microsoft Corporation. Licensed under the MIT License; see
// LICENSE-Microsoft.txt next to this file.

#include <windows.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfvirtualcamera.h>
#include <wrl/client.h>

#include <cstdio>
#include <cwchar>

#include "vcam.h"

using Microsoft::WRL::ComPtr;

namespace {

constexpr wchar_t kStopEventName[] =
    L"Local\\TeamsBackgroundsVirtualCameraStop";

void LogFailure(const wchar_t* message, HRESULT status) {
  if (SUCCEEDED(status)) return;
  std::wprintf(L"%s: 0x%08X\n", message, static_cast<unsigned>(status));
  std::fflush(stdout);
}

int RegisterSource(const wchar_t* dll_path, bool unregister) {
  HMODULE module = LoadLibraryW(dll_path);
  if (!module) {
    const HRESULT hr = HRESULT_FROM_WIN32(GetLastError());
    LogFailure(L"Could not load the virtual-camera source", hr);
    return 4;
  }

  const char* export_name = unregister ? "DllUnregisterServer" : "DllRegisterServer";
  using RegisterFunction = HRESULT(STDAPICALLTYPE*)();
  const auto register_function = reinterpret_cast<RegisterFunction>(
      GetProcAddress(module, export_name));
  if (!register_function) {
    const HRESULT hr = HRESULT_FROM_WIN32(GetLastError());
    LogFailure(L"Could not find the COM registration entry point", hr);
    FreeLibrary(module);
    return 5;
  }

  const HRESULT hr = register_function();
  LogFailure(L"COM registration failed", hr);
  FreeLibrary(module);
  return SUCCEEDED(hr) ? 0 : 6;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc == 3 && wcscmp(argv[1], L"register") == 0) {
    return RegisterSource(argv[2], false);
  }
  if (argc == 3 && wcscmp(argv[1], L"unregister") == 0) {
    return RegisterSource(argv[2], true);
  }
  if (argc != 1) {
    std::wprintf(L"usage: teams_backgrounds_vcam_host.exe [register|unregister DLL]\n");
    return 1;
  }

  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (FAILED(hr)) {
    LogFailure(L"COM initialization failed", hr);
    return 1;
  }

  hr = MFStartup(MF_VERSION);
  if (FAILED(hr)) {
    LogFailure(L"Media Foundation startup failed", hr);
    CoUninitialize();
    return 1;
  }

  ComPtr<IMFVirtualCamera> camera;
  hr = MFCreateVirtualCamera(
      MFVirtualCameraType_SoftwareCameraSource,
      MFVirtualCameraLifetime_Session, MFVirtualCameraAccess_CurrentUser,
      TEAMS_BACKGROUNDS_CAMERA_NAME, TEAMS_BACKGROUNDS_CAMERA_CLSID, nullptr, 0,
      &camera);
  if (FAILED(hr)) {
    LogFailure(L"MFCreateVirtualCamera failed", hr);
    MFShutdown();
    CoUninitialize();
    return 2;
  }

  hr = camera->Start(nullptr);
  if (FAILED(hr)) {
    LogFailure(L"IMFVirtualCamera::Start failed", hr);
    camera.Reset();
    MFShutdown();
    CoUninitialize();
    return 2;
  }

  HANDLE stop_event =
      CreateEventW(nullptr, TRUE, FALSE, kStopEventName);
  if (!stop_event) {
    hr = HRESULT_FROM_WIN32(GetLastError());
    LogFailure(L"Could not create the camera stop event", hr);
    camera->Stop();
    camera->Remove();
    camera->Shutdown();
    MFShutdown();
    CoUninitialize();
    return 3;
  }

  std::wprintf(L"VCAM_READY\n");
  std::fflush(stdout);
  WaitForSingleObject(stop_event, INFINITE);
  CloseHandle(stop_event);

  LogFailure(L"Virtual camera stop failed", camera->Stop());
  LogFailure(L"Virtual camera removal failed", camera->Remove());
  camera->Shutdown();
  MFShutdown();
  CoUninitialize();
  return 0;
}
