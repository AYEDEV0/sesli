using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace VoxaLoopback
{
    class Program
    {
        static readonly Guid CLSID_MMDeviceEnumerator = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
        static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
        static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
        static readonly Guid KSDATAFORMAT_SUBTYPE_PCM = new Guid("00000001-0000-0010-8000-00aa00389b71");
        static readonly Guid KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = new Guid("00000003-0000-0010-8000-00aa00389b71");

        const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
        const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
        const int TARGET_SAMPLE_RATE = 48000;

        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        class MMDeviceEnumerator { }

        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IMMDeviceEnumerator
        {
            [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
            [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
            [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
            [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr pClient);
            [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr pClient);
        }

        [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IMMDevice
        {
            [PreserveSig] int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
            [PreserveSig] int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
            [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
            [PreserveSig] int GetState(out int pdwState);
        }

        [Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAudioClient
        {
            [PreserveSig] int Initialize(int ShareMode, uint StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
            [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
            [PreserveSig] int GetStreamLatency(out long phnsLatency);
            [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
            [PreserveSig] int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
            [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
            [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
            [PreserveSig] int Start();
            [PreserveSig] int Stop();
            [PreserveSig] int Reset();
            [PreserveSig] int SetEventHandle(IntPtr eventHandle);
            [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
        }

        [Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAudioCaptureClient
        {
            [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
            [PreserveSig] int ReleaseBuffer(uint NumFramesRead);
            [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
        }

        [DllImport("Mmdevapi.dll", ExactSpelling = true)]
        static extern int ActivateAudioInterfaceAsync(
            [In, MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
            [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            [In] IntPtr activationParams,
            [In] IActivateAudioInterfaceCompletionHandler completionHandler,
            [Out, MarshalAs(UnmanagedType.IUnknown)] out object activationOperation);

        [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IActivateAudioInterfaceCompletionHandler
        {
            void ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation);
        }

        [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IActivateAudioInterfaceAsyncOperation
        {
            void GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
        }

        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

        static uint ResolveWindowAudioPid(IntPtr hWnd)
        {
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0) return 0;

            try
            {
                using (var proc = Process.GetProcessById((int)pid))
                {
                    if (string.Equals(proc.ProcessName, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))
                    {
                        uint childPid = 0;
                        EnumChildWindows(hWnd, (child, _) =>
                        {
                            uint cPid = 0;
                            GetWindowThreadProcessId(child, out cPid);
                            if (cPid != 0 && cPid != pid)
                            {
                                childPid = cPid;
                                return false;
                            }
                            return true;
                        }, IntPtr.Zero);
                        if (childPid != 0) return childPid;
                    }
                }
            }
            catch { }

            return pid;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct WAVEFORMATEX
        {
            public ushort wFormatTag;
            public ushort nChannels;
            public uint nSamplesPerSec;
            public uint nAvgBytesPerSec;
            public ushort nBlockAlign;
            public ushort wBitsPerSample;
            public ushort cbSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
        {
            public uint TargetProcessId;
            public int ProcessLoopbackMode;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct AUDIOCLIENT_ACTIVATION_PARAMS
        {
            public int ActivationType;
            public AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS ProcessLoopbackParams;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct PROPVARIANT_BLOB
        {
            public ushort vt;
            public ushort r1, r2, r3;
            public uint cbSize;
            public IntPtr pBlobData;
        }

        [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAgileObject { }

        class ActivationHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject
        {
            public readonly ManualResetEvent Done = new ManualResetEvent(false);
            public int HResult = -1;
            public object Client;
            public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op)
            {
                try { op.GetActivateResult(out HResult, out Client); }
                catch (Exception ex) { HResult = Marshal.GetHRForException(ex); }
                Done.Set();
            }
        }

        static volatile bool running = true;

        static void Main(string[] args)
        {
            uint targetPid = 0;
            uint excludePid = 0;
            bool testOnly = false;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--hwnd" && i + 1 < args.Length)
                {
                    long hwndVal;
                    if (long.TryParse(args[++i], out hwndVal) && hwndVal != 0)
                    {
                        uint pid = ResolveWindowAudioPid(new IntPtr(hwndVal));
                        if (pid != 0) targetPid = pid;
                    }
                }
                else if (args[i] == "--pid" && i + 1 < args.Length)
                {
                    uint.TryParse(args[++i], out targetPid);
                }
                else if (args[i] == "--exclude-pid" && i + 1 < args.Length)
                {
                    uint.TryParse(args[++i], out excludePid);
                }
                else if (args[i] == "--test")
                {
                    testOnly = true;
                }
            }

            Console.CancelKeyPress += (s, e) => { e.Cancel = true; running = false; };

            // Stdin kapanırsa (Electron parent kapandığında) temiz çık
            Thread stdinWatcher = new Thread(() =>
            {
                try
                {
                    using (var s = Console.OpenStandardInput())
                    {
                        byte[] buf = new byte[16];
                        while (s.Read(buf, 0, buf.Length) > 0) { }
                    }
                }
                catch { }
                running = false;
            });
            stdinWatcher.IsBackground = true;
            stdinWatcher.Start();

            Stream stdout = Console.OpenStandardOutput();

            while (running)
            {
                try
                {
                    bool usedProcessLoopback = false;
                    IAudioClient audioClient = null;
                    IntPtr formatPtr = IntPtr.Zero;
                    bool freeFormatWithCoTaskMem = false;
                    string currentDeviceId = null;

                    // Windows 11 / 10 Build >= 20348 ise Process Loopback dene (hedef pencere PID veya Voxa hariç tüm sistem)
                    if (targetPid != 0 || excludePid != 0)
                    {
                        uint pidToUse = targetPid != 0 ? targetPid : excludePid;
                        int mode = targetPid != 0 ? 0 : 1; // 0 = INCLUDE, 1 = EXCLUDE
                        if (TryActivateProcessLoopback(pidToUse, mode, out audioClient, out formatPtr))
                        {
                            usedProcessLoopback = true;
                            Console.Error.WriteLine("[VoxaLoopback] ProcessLoopback active pid=" + pidToUse + " mode=" + mode);
                        }
                    }

                    IMMDeviceEnumerator enumerator = null;
                    if (!usedProcessLoopback)
                    {
                        enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                        IMMDevice device;
                        int hrDev = enumerator.GetDefaultAudioEndpoint(0, 1, out device); // eRender, eMultimedia
                        if (hrDev != 0 || device == null)
                        {
                            Console.Error.WriteLine("[VoxaLoopback] GetDefaultAudioEndpoint failed: 0x" + hrDev.ToString("X8"));
                            if (testOnly) return;
                            Thread.Sleep(500);
                            continue;
                        }

                        device.GetId(out currentDeviceId);
                        object obj;
                        Guid iid = IID_IAudioClient;
                        int hrAct = device.Activate(ref iid, 23, IntPtr.Zero, out obj);
                        if (hrAct != 0 || obj == null)
                        {
                            Console.Error.WriteLine("[VoxaLoopback] Activate failed: 0x" + hrAct.ToString("X8"));
                            if (testOnly) return;
                            Thread.Sleep(500);
                            continue;
                        }

                        audioClient = (IAudioClient)obj;
                        int hrFmt = audioClient.GetMixFormat(out formatPtr);
                        if (hrFmt != 0 || formatPtr == IntPtr.Zero)
                        {
                            Console.Error.WriteLine("[VoxaLoopback] GetMixFormat failed: 0x" + hrFmt.ToString("X8"));
                            if (testOnly) return;
                            Thread.Sleep(500);
                            continue;
                        }
                        freeFormatWithCoTaskMem = true;

                        int hrInit = audioClient.Initialize(0, AUDCLNT_STREAMFLAGS_LOOPBACK, 10000000, 0, formatPtr, IntPtr.Zero);
                        if (hrInit != 0)
                        {
                            Console.Error.WriteLine("[VoxaLoopback] Initialize failed: 0x" + hrInit.ToString("X8"));
                            Marshal.FreeCoTaskMem(formatPtr);
                            if (testOnly) return;
                            Thread.Sleep(500);
                            continue;
                        }
                    }

                    WAVEFORMATEX fmt = Marshal.PtrToStructure<WAVEFORMATEX>(formatPtr);
                    bool isFloat = (fmt.wFormatTag == 3);
                    if (fmt.wFormatTag == 0xFFFE && fmt.cbSize >= 22)
                    {
                        byte[] guidBytes = new byte[16];
                        Marshal.Copy(new IntPtr(formatPtr.ToInt64() + 24), guidBytes, 0, 16);
                        Guid subFormat = new Guid(guidBytes);
                        isFloat = (subFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT);
                    }

                    if (freeFormatWithCoTaskMem)
                    {
                        Marshal.FreeCoTaskMem(formatPtr);
                    }
                    else
                    {
                        Marshal.FreeHGlobal(formatPtr);
                    }

                    Guid iidCap = IID_IAudioCaptureClient;
                    object capObj;
                    int hrSvc = audioClient.GetService(ref iidCap, out capObj);
                    if (hrSvc != 0 || capObj == null)
                    {
                        Console.Error.WriteLine("[VoxaLoopback] GetService failed: 0x" + hrSvc.ToString("X8"));
                        if (testOnly) return;
                        Thread.Sleep(500);
                        continue;
                    }

                    IAudioCaptureClient captureClient = (IAudioCaptureClient)capObj;
                    int hrStart = audioClient.Start();
                    if (hrStart != 0)
                    {
                        Console.Error.WriteLine("[VoxaLoopback] Start failed: 0x" + hrStart.ToString("X8"));
                        if (testOnly) return;
                        Thread.Sleep(500);
                        continue;
                    }

                    Console.Error.WriteLine(string.Format(
                        "[VoxaLoopback] Started: ch={0} rate={1} bits={2} float={3} processLoopback={4}",
                        fmt.nChannels, fmt.nSamplesPerSec, fmt.wBitsPerSample, isFloat, usedProcessLoopback));

                    if (testOnly)
                    {
                        Thread.Sleep(150);
                        uint pktSize = 0;
                        captureClient.GetNextPacketSize(out pktSize);
                        Console.Error.WriteLine("[VoxaLoopback] Test packet frames=" + pktSize);
                        audioClient.Stop();
                        return;
                    }

                    byte[] outBuffer = new byte[8192 * 8];
                    Stopwatch deviceCheckWatch = Stopwatch.StartNew();
                    Stopwatch silenceWatch = Stopwatch.StartNew();

                    while (running)
                    {
                        // Her 1.5 saniyede bir varsayılan ses aygıtı değişmiş mi kontrol et
                        if (!usedProcessLoopback && enumerator != null && deviceCheckWatch.ElapsedMilliseconds >= 1500)
                        {
                            deviceCheckWatch.Restart();
                            IMMDevice curDef;
                            if (enumerator.GetDefaultAudioEndpoint(0, 1, out curDef) == 0 && curDef != null)
                            {
                                string newId;
                                curDef.GetId(out newId);
                                if (newId != currentDeviceId)
                                {
                                    Console.Error.WriteLine("[VoxaLoopback] Default audio device changed, reattaching...");
                                    break;
                                }
                            }
                        }

                        uint packetLength = 0;
                        int hrNext = captureClient.GetNextPacketSize(out packetLength);
                        if (hrNext != 0) break;

                        if (packetLength == 0)
                        {
                            // WASAPI sessizlikte paket vermez; WebRTC stream'in akıcı kalması için 20ms sessizlik gönder
                            if (silenceWatch.ElapsedMilliseconds >= 20)
                            {
                                int silentFrames = (int)(TARGET_SAMPLE_RATE * 20 / 1000); // 960 frame @ 48kHz
                                int byteCount = silentFrames * 2 * 4;
                                Array.Clear(outBuffer, 0, byteCount);
                                stdout.Write(outBuffer, 0, byteCount);
                                stdout.Flush();
                                silenceWatch.Restart();
                            }
                            Thread.Sleep(5);
                            continue;
                        }

                        silenceWatch.Restart();

                        while (packetLength > 0 && running)
                        {
                            IntPtr dataPtr;
                            uint numFrames;
                            uint flags;
                            ulong devPos, qpcPos;

                            int hrBuf = captureClient.GetBuffer(out dataPtr, out numFrames, out flags, out devPos, out qpcPos);
                            if (hrBuf != 0)
                            {
                                packetLength = 0;
                                break;
                            }

                            if (numFrames > 0)
                            {
                                int writtenBytes = ConvertAndResampleToStereo48kFloat(
                                    dataPtr, (int)numFrames, (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0,
                                    fmt.nChannels, (int)fmt.nSamplesPerSec, fmt.wBitsPerSample, isFloat,
                                    ref outBuffer);

                                if (writtenBytes > 0)
                                {
                                    stdout.Write(outBuffer, 0, writtenBytes);
                                    stdout.Flush();
                                }
                            }

                            captureClient.ReleaseBuffer(numFrames);
                            if (captureClient.GetNextPacketSize(out packetLength) != 0)
                                break;
                        }
                    }

                    try { audioClient.Stop(); } catch { }
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("[VoxaLoopback] Error: " + ex.Message);
                    if (testOnly) return;
                    Thread.Sleep(500);
                }
            }
        }

        static bool TryActivateProcessLoopback(uint pid, int mode, out IAudioClient client, out IntPtr formatPtr)
        {
            client = null;
            formatPtr = IntPtr.Zero;
            IntPtr apPtr = IntPtr.Zero;
            IntPtr pvPtr = IntPtr.Zero;

            try
            {
                var ap = new AUDIOCLIENT_ACTIVATION_PARAMS
                {
                    ActivationType = 1,
                    ProcessLoopbackParams = new AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
                    {
                        TargetProcessId = pid,
                        ProcessLoopbackMode = mode
                    }
                };
                apPtr = Marshal.AllocHGlobal(Marshal.SizeOf(ap));
                Marshal.StructureToPtr(ap, apPtr, false);

                var pv = new PROPVARIANT_BLOB
                {
                    vt = 65,
                    cbSize = (uint)Marshal.SizeOf(ap),
                    pBlobData = apPtr
                };
                pvPtr = Marshal.AllocHGlobal(Marshal.SizeOf(pv));
                Marshal.StructureToPtr(pv, pvPtr, false);

                var handler = new ActivationHandler();
                object op;
                int hr = ActivateAudioInterfaceAsync("VAD\\Process_Loopback", IID_IAudioClient, pvPtr, handler, out op);
                if (hr != 0) { Console.Error.WriteLine("[VoxaLoopback] ActivateAudioInterfaceAsync failed: 0x" + hr.ToString("X8")); return false; }

                if (!handler.Done.WaitOne(3000) || handler.HResult != 0 || handler.Client == null)
                {
                    Console.Error.WriteLine("[VoxaLoopback] Process loopback activation failed: hr=0x" + handler.HResult.ToString("X8") + " client=" + (handler.Client != null));
                    return false;
                }

                client = (IAudioClient)handler.Client;

                // 48kHz Stereo 32-bit Float format oluştur
                var wf = new WAVEFORMATEX
                {
                    wFormatTag = 3, // IEEE_FLOAT
                    nChannels = 2,
                    nSamplesPerSec = TARGET_SAMPLE_RATE,
                    wBitsPerSample = 32,
                    nBlockAlign = 8,
                    nAvgBytesPerSec = TARGET_SAMPLE_RATE * 8,
                    cbSize = 0
                };
                formatPtr = Marshal.AllocHGlobal(Marshal.SizeOf(wf));
                Marshal.StructureToPtr(wf, formatPtr, false);

                int hrInit = client.Initialize(0, AUDCLNT_STREAMFLAGS_LOOPBACK, 200000, 0, formatPtr, IntPtr.Zero);
                if (hrInit != 0)
                {
                    Console.Error.WriteLine("[VoxaLoopback] Process loopback Initialize failed: 0x" + hrInit.ToString("X8"));
                    Marshal.FreeHGlobal(formatPtr);
                    formatPtr = IntPtr.Zero;
                    client = null;
                    return false;
                }

                return true;
            }
            catch
            {
                if (formatPtr != IntPtr.Zero) Marshal.FreeHGlobal(formatPtr);
                formatPtr = IntPtr.Zero;
                client = null;
                return false;
            }
            finally
            {
                if (apPtr != IntPtr.Zero) Marshal.FreeHGlobal(apPtr);
                if (pvPtr != IntPtr.Zero) Marshal.FreeHGlobal(pvPtr);
            }
        }

        static float[] tempStereo = new float[0];

        static int ConvertAndResampleToStereo48kFloat(
            IntPtr dataPtr, int frames, bool isSilent,
            int channels, int sampleRate, int bitsPerSample, bool isFloat,
            ref byte[] outBuffer)
        {
            if (frames <= 0 || channels <= 0) return 0;

            int outFrames = (sampleRate == TARGET_SAMPLE_RATE)
                ? frames
                : Math.Max(1, (int)Math.Round((double)frames * TARGET_SAMPLE_RATE / sampleRate));

            int neededOutBytes = outFrames * 2 * 4;
            if (outBuffer.Length < neededOutBytes)
            {
                outBuffer = new byte[neededOutBytes];
            }

            if (isSilent)
            {
                Array.Clear(outBuffer, 0, neededOutBytes);
                return neededOutBytes;
            }

            if (tempStereo.Length < frames * 2)
            {
                tempStereo = new float[frames * 2];
            }

            int bytesPerSample = bitsPerSample / 8;
            int frameBytes = channels * bytesPerSample;
            byte[] raw = new byte[frames * frameBytes];
            Marshal.Copy(dataPtr, raw, 0, raw.Length);

            for (int f = 0; f < frames; f++)
            {
                int baseOff = f * frameBytes;
                float fl = ReadSample(raw, baseOff, bitsPerSample, isFloat);
                float fr = channels >= 2 ? ReadSample(raw, baseOff + bytesPerSample, bitsPerSample, isFloat) : fl;

                if (channels > 2)
                {
                    // 5.1 / 7.1 (THX Spatial ch=8) stereo downmix: FL/FR + Center(ch2) + Rear/Side(ch4..ch7)
                    float fc = channels >= 3 ? ReadSample(raw, baseOff + 2 * bytesPerSample, bitsPerSample, isFloat) : 0f;
                    float bl = channels >= 5 ? ReadSample(raw, baseOff + 4 * bytesPerSample, bitsPerSample, isFloat) : 0f;
                    float br = channels >= 6 ? ReadSample(raw, baseOff + 5 * bytesPerSample, bitsPerSample, isFloat) : 0f;
                    float sl = channels >= 7 ? ReadSample(raw, baseOff + 6 * bytesPerSample, bitsPerSample, isFloat) : 0f;
                    float sr = channels >= 8 ? ReadSample(raw, baseOff + 7 * bytesPerSample, bitsPerSample, isFloat) : 0f;

                    float l = fl + 0.707f * fc + 0.5f * bl + 0.5f * sl;
                    float r = fr + 0.707f * fc + 0.5f * br + 0.5f * sr;

                    // Soft clip koruma
                    if (l > 1f) l = 1f; else if (l < -1f) l = -1f;
                    if (r > 1f) r = 1f; else if (r < -1f) r = -1f;

                    tempStereo[f * 2] = l;
                    tempStereo[f * 2 + 1] = r;
                }
                else
                {
                    tempStereo[f * 2] = fl;
                    tempStereo[f * 2 + 1] = fr;
                }
            }

            if (sampleRate == TARGET_SAMPLE_RATE)
            {
                Buffer.BlockCopy(tempStereo, 0, outBuffer, 0, neededOutBytes);
            }
            else
            {
                // Basit lineer resample (44.1kHz -> 48kHz vb.)
                for (int i = 0; i < outFrames; i++)
                {
                    double srcPos = (double)i * (frames - 1) / Math.Max(1, outFrames - 1);
                    int idx0 = (int)srcPos;
                    int idx1 = Math.Min(frames - 1, idx0 + 1);
                    float frac = (float)(srcPos - idx0);

                    float l = tempStereo[idx0 * 2] * (1f - frac) + tempStereo[idx1 * 2] * frac;
                    float r = tempStereo[idx0 * 2 + 1] * (1f - frac) + tempStereo[idx1 * 2 + 1] * frac;

                    Buffer.BlockCopy(BitConverter.GetBytes(l), 0, outBuffer, i * 8, 4);
                    Buffer.BlockCopy(BitConverter.GetBytes(r), 0, outBuffer, i * 8 + 4, 4);
                }
            }

            return neededOutBytes;
        }

        static float ReadSample(byte[] buf, int offset, int bitsPerSample, bool isFloat)
        {
            if (isFloat && bitsPerSample == 32)
            {
                return BitConverter.ToSingle(buf, offset);
            }
            if (bitsPerSample == 16)
            {
                return BitConverter.ToInt16(buf, offset) / 32768f;
            }
            if (bitsPerSample == 24)
            {
                int val = buf[offset] | (buf[offset + 1] << 8) | ((sbyte)buf[offset + 2] << 16);
                return val / 8388608f;
            }
            if (bitsPerSample == 32 && !isFloat)
            {
                return BitConverter.ToInt32(buf, offset) / 2147483648f;
            }
            return 0f;
        }
    }
}
