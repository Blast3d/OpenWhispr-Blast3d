// Built for tests only. These fakes never access a real window, clipboard or keyboard.
using System;
using System.Collections.Generic;
using System.Windows.Forms;
using System.Runtime.InteropServices;

internal class GuardTests : Desktop {
    private int checks, held, sent;
    private string scenario;
    private readonly List<string> events = new List<string>();

    internal override IntPtr Foreground() {
        checks++;
        return new IntPtr(scenario == "background" || (scenario == "switched" && checks > 1) ? 2 : 1);
    }
    internal override bool Down(Keys key) { return (int)key == held; }
    internal override int[] FocusedId() {
        if (scenario == "stale") throw new InvalidOperationException();
        if (scenario == "lost") return null;
        return new int[] { 42, scenario == "terminal" ? 2 : -7 };
    }
    internal override uint Send(Input[] keys) {
        foreach (Input k in keys) events.Add(k.Key + (k.Flags == 2 ? "-" : "+"));
        if (scenario == "partial" && keys.Length > 1) return (uint)sent;
        return (uint)keys.Length;
    }
    static void Verify(string action, string scenario, int expected, string sequence, int held = 0,
                       int sent = 0, string hwnd = "1", string id = "42,-7") {
        GuardTests d = new GuardTests { scenario = scenario, held = held, sent = sent };
        int result = ChatInput.Run(new[] { action, hwnd, id }, d);
        if (result != expected || String.Join(",", d.events) != sequence)
            throw new Exception(action + " " + scenario + " returned " + result + " " + String.Join(",", d.events));
    }
    public static int Main(string[] args) {
        if (Marshal.SizeOf(typeof(Input)) != (IntPtr.Size == 8 ? 40 : 28) ||
            Marshal.OffsetOf(typeof(Input), "data").ToInt32() != IntPtr.Size)
            throw new Exception("Invalid Win32 INPUT layout");
        if (args.Length > 0) return ChatInput.Run(args, new GuardTests());
        Verify("other", "", 1, "");
        foreach (string id in new[] { "", "42", "42,2\n", "42,+1", "42,2147483648", "42," + new string('1',50) })
            Verify("paste", "", 1, "", id:id);
        foreach (string hwnd in new[] { "0", "FF!", "1\n", "1FFFFFFFFFFFFFFFF" })
            Verify("paste", "", 1, "", hwnd:hwnd);
        foreach (string action in new[] { "paste", "enter" }) {
            foreach (string mode in new[] { "background", "switched" }) Verify(action, mode, 2, "");
            foreach (string mode in new[] { "terminal", "stale", "lost" }) Verify(action, mode, 3, "");
            foreach (int key in new[] { 16, 17, 18, 91, 92 }) Verify(action, "", 4, "", held:key);
        }
        Verify("paste", "", 0, "17+,86+,86-,17-");
        Verify("enter", "", 0, "13+,13-");
        Verify("paste", "partial", 5, "17+,86+,86-,17-,17-", sent:1);
        Verify("paste", "partial", 5, "17+,86+,86-,17-,86-,17-", sent:2);
        Verify("paste", "partial", 5, "17+,86+,86-,17-,17-", sent:3);
        Verify("enter", "partial", 5, "13+,13-,13-", sent:1);
        return 0;
    }
}
