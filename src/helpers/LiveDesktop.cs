using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;

// Hosted by a single, short-lived Windows PowerShell worker. The only values
// crossing the pipe are control names, geometry, identities and fixed statuses.
public static class LiveDesktop {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint kind);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref INPUT time);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint size, tick; }

    class Item {
        public AutomationElement Element;
        public string Key, Label;
        public ControlType Type;
        public Rect Bounds;
    }

    static Dictionary<string, Item> controls = new Dictionary<string, Item>();
    static string window;
    static uint input;
    static int serial;
    static List<AutomationElement> scrolls = new List<AutomationElement>();
    static readonly HashSet<ControlType> types = new HashSet<ControlType> {
        ControlType.Button, ControlType.CheckBox, ControlType.RadioButton, ControlType.TabItem,
        ControlType.ComboBox, ControlType.Hyperlink, ControlType.MenuItem, ControlType.Edit,
        ControlType.ListItem, ControlType.TreeItem, ControlType.SplitButton
    };

    static string Identity(IntPtr h) {
        uint pid;
        if (h == IntPtr.Zero || GetWindowThreadProcessId(h, out pid) == 0) return null;
        return h.ToInt64() + "-" + pid;
    }

    static string Window() { return Identity(GetForegroundWindow()); }

    static uint LastInput() {
        INPUT t = new INPUT {size = 8};
        if (!GetLastInputInfo(ref t)) throw new InvalidOperationException();
        return t.tick;
    }

    static object Fail(string error) { return new {ok=false, error=error}; }

    public static object Inspect() {
        try {
            SetThreadDpiAwarenessContext(new IntPtr(-4));
            controls.Clear();
            scrolls.Clear();
            var h = GetForegroundWindow();
            window = Identity(h);
            if (window == null) return Fail("unavailable");
            input = LastInput();
            var root = AutomationElement.FromHandle(h);
            var queue = new Queue<AutomationElement>();
            var view = TreeWalker.ControlViewWalker;
            var result = new List<object>();
            queue.Enqueue(root);
            int budget = 600;
            int scan = ++serial;
            var cache = new CacheRequest();
            foreach (var prop in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty,
              AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty,
              AutomationElement.IsEnabledProperty, AutomationElement.IsPasswordProperty,
              AutomationElement.IsScrollPatternAvailableProperty, AutomationElement.RuntimeIdProperty })
                cache.Add(prop);
            while (queue.Count != 0 && budget > 0 && result.Count < 100) {
                var parent = queue.Dequeue();
                if (parent == root && (bool)parent.GetCurrentPropertyValue(AutomationElement.IsScrollPatternAvailableProperty))
                    scrolls.Add(parent);
                for (var el = view.GetFirstChild(parent, cache); el != null && budget-- > 0 && result.Count < 100;
                    el = view.GetNextSibling(el, cache)) {
                    var c = el.Cached;
                    if (c.IsOffscreen || !c.IsEnabled || c.IsPassword) continue;
                    if ((bool)el.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty))
                        scrolls.Add(el);
                    var type = c.ControlType;
                    if (type != ControlType.Edit && type != ControlType.Text) queue.Enqueue(el);
                    if (!types.Contains(type)) continue;
                    Rect b = c.BoundingRectangle;
                    if (b.IsEmpty || b.Width < 2 || b.Height < 2) continue;
                    string name = c.Name;
                    if (String.IsNullOrWhiteSpace(name) || name.Length > 160) continue;
                    string key = String.Join(".", (int[])el.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty));
                    string id = scan + "-" + result.Count;
                    controls.Add(id,new Item {Element=el, Key=key, Label=name, Type=type, Bounds=b});
                    result.Add(new {id=id, key=key, label=name, role=type.ProgrammaticName.Substring(12),
                        x=(int)b.X, y=(int)b.Y, width=(int)b.Width, height=(int)b.Height});
                }
            }
            if (Window()!=window || input!=LastInput()) return Fail("stale");
            // The truncated tail could contain another control with the same
            // name or another scroll region. Only displayed badges are safe.
            return new {ok=true, window=window, inputStamp=input, controls=result,
                limited=budget<=0 || result.Count>=100};
        } catch { window=null; return Fail("unavailable"); }
    }

    static bool Visible(AutomationElement el, Rect b) {
        if (b.IsEmpty) return false;
        var pt = new POINT {x=(int)(b.Left+b.Width/2), y=(int)(b.Top+b.Height/2)};
        if (GetAncestor(WindowFromPoint(pt), 2) != GetForegroundWindow()) return false;
        var hit = AutomationElement.FromPoint(new Point(pt.x,pt.y));
        for (int i=0; i<8 && hit!=null; i++) {
            if (Automation.Compare(hit,el)) return true;
            hit = TreeWalker.RawViewWalker.GetParent(hit);
        }
        return false;
    }

    public static object Act(string expected, string id, string verb, string text) {
        try {
            if (window == null || expected != window || Window()!=expected || input!=LastInput()) return Fail("stale");
            Action action = null;
            object p;
            if (verb=="scrollUp" || verb=="scrollDown") {
                if (scrolls.Count!=1) return Fail(scrolls.Count==0 ? "unsupported" : "ambiguous");
                var page = scrolls[0];
                if (!Visible(page,page.Current.BoundingRectangle) || !page.TryGetCurrentPattern(ScrollPattern.Pattern,out p))
                    return Fail("unsupported");
                var scroll = (ScrollPattern)p;
                if (!scroll.Current.VerticallyScrollable) return Fail("unsupported");
                action = () => scroll.Scroll(ScrollAmount.NoAmount,verb=="scrollUp" ? ScrollAmount.LargeDecrement : ScrollAmount.LargeIncrement);
            } else {
                Item item;
                if (!controls.TryGetValue(id,out item)) return Fail("stale");
                var el = item.Element;
                var c = el.Current;
                if (!c.IsEnabled || c.IsOffscreen || c.IsPassword || c.Name!=item.Label ||
                    c.BoundingRectangle!=item.Bounds || c.ControlType!=item.Type ||
                    String.Join(".",el.GetRuntimeId())!=item.Key || !Visible(el,item.Bounds)) return Fail("stale");
                if (verb=="type") {
                    var hwnd=new IntPtr(c.NativeWindowHandle);
                    int style=GetWindowLong(hwnd,-16);
                    // Require a native single-line edit. WinForms decorates the
                    // Edit class name and exposes both Text and Value patterns.
                    if (item.Type!=ControlType.Edit || hwnd==IntPtr.Zero ||
                        !(c.ClassName=="Edit" || c.ClassName.StartsWith("WindowsForms10.EDIT.",StringComparison.OrdinalIgnoreCase)) ||
                        style==0 || (style & (0x4|0x20|0x800))!=0 ||
                        String.IsNullOrWhiteSpace(text) || text.Length>200 ||
                        Array.Exists(text.ToCharArray(),Char.IsControl) ||
                        !el.TryGetCurrentPattern(ValuePattern.Pattern,out p)) return Fail("blocked");
                    var value=(ValuePattern)p;
                    if (value.Current.IsReadOnly || !String.IsNullOrEmpty(value.Current.Value)) return Fail("blocked");
                    action=()=>value.SetValue(text);
                } else if (verb=="focus" && c.IsKeyboardFocusable) action=el.SetFocus;
                else if (verb=="click" && item.Type!=ControlType.Edit) {
                    if (el.TryGetCurrentPattern(InvokePattern.Pattern,out p)) action=((InvokePattern)p).Invoke;
                    else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern,out p)) action=((SelectionItemPattern)p).Select;
                    else if (el.TryGetCurrentPattern(TogglePattern.Pattern,out p)) action=((TogglePattern)p).Toggle;
                    else if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out p)) action=((ExpandCollapsePattern)p).Expand;
                }
            }
            if (action==null) return Fail("unsupported");
            if (Window()!=expected || input!=LastInput()) return Fail("stale");
            action();
            return new {ok=true};
        } catch { return Fail("unavailable"); }
        finally { window=null; controls.Clear(); scrolls.Clear(); }
    }
}
