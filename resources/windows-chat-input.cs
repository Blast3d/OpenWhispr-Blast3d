// One guarded action per process. The host never passes the clipboard contents.
// Build with scripts/build-windows-chat-input.js against .NET Framework.
using System;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Automation;
using System.Windows.Forms;

internal class Desktop {
    // INPUT's union needs space for MOUSEINPUT even for keyboard events.
    [StructLayout(LayoutKind.Sequential)]
    private struct Mouse {
        public int X, Y;
        public uint Data, Flags, Time;
        public IntPtr Extra;
    }
    [StructLayout(LayoutKind.Explicit)]
    private struct Payload {
        [FieldOffset(0)] public Mouse Padding;
        [FieldOffset(0)] public ushort Key;
        [FieldOffset(4)] public uint Flags;
    }
    [StructLayout(LayoutKind.Sequential)]
    internal struct Input {
        private uint type;
        private Payload data;
        internal ushort Key { get { return data.Key; } }
        internal uint Flags { get { return data.Flags; } }
        internal Input(Keys key, bool up) {
            type = 1; // INPUT_KEYBOARD
            data = new Payload { Key = (ushort)key, Flags = up ? 2u : 0u };
        }
    }

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] keys, int size);

    internal virtual IntPtr Foreground() { return GetForegroundWindow(); }
    internal virtual bool Down(Keys key) { return (GetAsyncKeyState((int)key) & 0x8000) != 0; }
    internal virtual int[] FocusedId() {
        var focused = AutomationElement.FocusedElement;
        return focused != null && focused.Current.HasKeyboardFocus ? focused.GetRuntimeId() : null;
    }
    internal virtual uint Send(Input[] keys) {
        return SendInput((uint)keys.Length, keys, Marshal.SizeOf(typeof(Input)));
    }
}

internal static class ChatInput {
    private static readonly Keys[] Modifiers = {
        Keys.ShiftKey, Keys.ControlKey, Keys.Menu, Keys.LWin, Keys.RWin
    };

    internal static int Run(string[] args, Desktop desktop) {
        if (args.Length != 3 || (args[0] != "paste" && args[0] != "enter")) return 1;
        long handle;
        if (!Regex.IsMatch(args[1], @"\A[0-9a-fA-F]{1,16}\z") ||
            !long.TryParse(args[1], NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out handle) ||
            handle == 0 || (IntPtr.Size == 4 && handle > UInt32.MaxValue)) return 1;
        var hwnd = IntPtr.Size == 4 ? new IntPtr(unchecked((int)handle)) : new IntPtr(handle);
        if (!Regex.IsMatch(args[2], @"\A-?[0-9]{1,10}(,-?[0-9]{1,10}){1,31}\z")) return 1;
        var parts = args[2].Split(',');
        var expected = new int[parts.Length];
        for (int i = 0; i < parts.Length; i++) {
            if (!int.TryParse(parts[i], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out expected[i])) return 1;
        }

        bool paste = args[0] == "paste";
        var down = paste ? new[] { Keys.ControlKey, Keys.V } : new[] { Keys.Enter };
        var input = new Desktop.Input[down.Length * 2];
        for (int i = 0; i < down.Length; i++) {
            input[i] = new Desktop.Input(down[i], false);
            input[input.Length - 1 - i] = new Desktop.Input(down[i], true);
        }

        // Recheck after the cross-process UIA read. Never try to steal focus back.
        if (desktop.Foreground() != hwnd) return 2;
        try {
            int[] focused = desktop.FocusedId();
            if (focused == null || !expected.SequenceEqual(focused)) return 3;
        } catch (Exception) { return 3; }
        foreach (var key in Modifiers) if (desktop.Down(key)) return 4;
        if (desktop.Foreground() != hwnd) return 2;

        uint sent = desktop.Send(input);
        if (sent != input.Length) {
            // Only release keys we pressed. Never repeat an uncertain action.
            int held = Math.Min((int)sent, input.Length - (int)sent);
            if (held > 0) desktop.Send(input.Skip(input.Length - held).ToArray());
            return 5;
        }
        Console.WriteLine(paste ? "PASTE_SENT" : "ENTER_SENT");
        return 0;
    }

    [MTAThread]
    public static int Main(string[] args) {
        try { return Run(args, new Desktop()); }
        catch (Exception) { return 5; }
    }
}
