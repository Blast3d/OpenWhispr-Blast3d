// Only opened by desktopVoiceBenchmark.cjs --run. Each line is an observed
// WinForms event or a reply from the UI thread, never a window title or value.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public sealed class DesktopVoiceWindow : Form {
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hwnd, int show);

    private DesktopVoiceWindow(string suffix) {
        Text = "OpenWhispr desktop voice test";
        ClientSize = new Size(500, 250);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        KeyPreview = true;
        KeyDown += (s, e) => { if (e.KeyCode == Keys.Enter) Console.WriteLine("enter"); };

        AddButton("Zebra Options " + suffix, 16, 12, "click");
        AddButton("Zebra Twin " + suffix, 16, 58, "unexpected click");
        AddButton("Zebra Twin " + suffix, 254, 58, "unexpected click");

        string name = "Zebra Search " + suffix;
        Controls.Add(new Label { Text = name, Bounds = new Rectangle(16, 115, 218, 25) });
        var field = new TextBox { AccessibleName = name, Bounds = new Rectangle(254, 111, 230, 28) };
        field.TextChanged += (s, e) => Console.WriteLine(field.Text == "Hello" ? "typed" : "unexpected value");
        Controls.Add(field);

        var tabs = new TabControl { Bounds = new Rectangle(16, 156, 468, 78) };
        tabs.TabPages.Add("Zebra Home " + suffix);
        tabs.TabPages.Add("Zebra Details " + suffix);
        var list = new ListBox { Dock = DockStyle.Fill, IntegralHeight = false };
        for (int i = 0; i < 12; i++) list.Items.Add("Row " + i);
        tabs.TabPages[1].Controls.Add(list);
        // Confirm the visible range changed. A successful UIA call alone
        // cannot tell us whether anything actually moved in either direction.
        var watch = new System.Windows.Forms.Timer { Interval = 30 };
        bool scrolled = false;
        watch.Tick += (s, e) => {
            if (!list.Visible || scrolled == (list.TopIndex > 0)) return;
            scrolled = list.TopIndex > 0;
            Console.WriteLine(scrolled ? "down" : "up");
        };
        watch.Start();
        FormClosed += (s, e) => watch.Dispose();
        tabs.SelectedIndexChanged += (s, e) => {
            if (tabs.SelectedIndex == 1) Console.WriteLine("details");
        };
        Controls.Add(tabs);
        // Only requested by the integration fixture, after selecting Details.
        field.GotFocus += (s, e) => {
            if (tabs.SelectedIndex == 1) Console.WriteLine("focused");
        };
        Shown += (s, e) => {
            // Keep the PowerShell host hidden. Windows can apply its initial
            // SW_HIDE to the first GUI window too, even when it has focus.
            ShowWindow(Handle, 5);
            Activate();
            new Thread(ReadProbes) { IsBackground = true }.Start();
        };
        // UIA can deactivate/reactivate a child edit without moving the
        // foreground HWND. Keep the same native check as the per-step probe.
        Deactivate += (s, e) => {
            if (GetForegroundWindow() != Handle) Console.WriteLine("foreground lost");
        };
    }

    private void AddButton(string label, int x, int y, string result) {
        var button = new Button { Text = label, Bounds = new Rectangle(x, y, 230, 36) };
        button.Click += (s, e) => Console.WriteLine(result);
        Controls.Add(button);
    }

    // Reading on a separate thread keeps the automation provider responsive.
    // A probe acts as a barrier for events queued on the form's message loop.
    private void ReadProbes() {
        try {
            while (Console.ReadLine() == "probe") {
                Invoke(new Action(() => Console.WriteLine(
                    GetForegroundWindow() == Handle ? "active" : "foreground lost")));
            }
            BeginInvoke(new Action(Close));
        } catch (InvalidOperationException) { /* Window closed by the user. */ }
    }

    public static void Run(string suffix) {
        Application.EnableVisualStyles();
        using (var window = new DesktopVoiceWindow(suffix)) Application.Run(window);
    }
}
