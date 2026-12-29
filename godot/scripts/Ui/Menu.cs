using System;
using System.Collections.Generic;
using System.Linq;
using Godot;
using static Vastro.U;

namespace Vastro;

public sealed class Prefs
{
    public int Quality = 2;
    public double Sens = 1, Volume = 0.8, Fov = 95;
    public bool Full = true, Vsync = true, Fps = true;
    private const string File = "user://prefs.cfg";
    public static Prefs Load()
    {
        var c = new ConfigFile();
        var p = new Prefs();
        if (c.Load(File) != Error.Ok) return p;
        p.Quality = Math.Clamp((int)c.GetValue("a", "quality", 2), 0, 2);
        p.Sens = Clamp((double)c.GetValue("a", "sens", 1.0), 0.1, 4);
        p.Volume = Clamp01((double)c.GetValue("a", "volume", 0.8));
        p.Fov = Clamp((double)c.GetValue("a", "fov", 95.0), 70, 120);
        p.Full = (bool)c.GetValue("a", "full", true);
        p.Vsync = (bool)c.GetValue("a", "vsync", true);
        p.Fps = (bool)c.GetValue("a", "fps", true);
        return p;
    }
    public void Save()
    {
        var c = new ConfigFile();
        c.SetValue("a", "quality", Quality);
        c.SetValue("a", "sens", Sens);
        c.SetValue("a", "volume", Volume);
        c.SetValue("a", "fov", Fov);
        c.SetValue("a", "full", Full);
        c.SetValue("a", "vsync", Vsync);
        c.SetValue("a", "fps", Fps);
        c.Save(File);
    }
}

/// Начало, пауза, гибель и победа: один и тот же лист с разными словами.
public partial class Menu : Control
{
    private readonly Label title, text;
    private readonly VBoxContainer list, options;
    private readonly ColorRect back;
    private readonly Prefs prefs;
    private readonly Action changed;

    public Menu(Prefs p, Action onChange)
    {
        prefs = p;
        changed = onChange;
        SetAnchorsPreset(LayoutPreset.FullRect);
        ProcessMode = ProcessModeEnum.Always;
        Theme = MakeTheme();
        back = new ColorRect { Color = new(0.02f, 0.05f, 0.11f, 0.72f) };
        back.SetAnchorsPreset(LayoutPreset.FullRect);
        AddChild(back);
        var box = new VBoxContainer { CustomMinimumSize = new(560, 0) };
        box.AddThemeConstantOverride("separation", 14);
        var mid = new CenterContainer();
        mid.SetAnchorsPreset(LayoutPreset.FullRect);
        mid.AddChild(box);
        AddChild(mid);
        title = new Label { HorizontalAlignment = HorizontalAlignment.Center };
        title.AddThemeFontOverride("font", Hud.Bold);
        title.AddThemeFontSizeOverride("font_size", 58);
        title.AddThemeColorOverride("font_color", Rgb(0xffc46a));
        text = new Label { HorizontalAlignment = HorizontalAlignment.Center, AutowrapMode = TextServer.AutowrapMode.WordSmart };
        list = new VBoxContainer();
        list.AddThemeConstantOverride("separation", 8);
        options = new VBoxContainer();
        options.AddThemeConstantOverride("separation", 6);
        foreach (var c in new Control[] { title, text, list, options }) box.AddChild(c);
        Options();
    }

    private static Theme MakeTheme()
    {
        var t = new Theme { DefaultFont = Hud.Plain, DefaultFontSize = 18 };
        StyleBoxFlat Box(int c, float a, int edge) => new() { BgColor = new(Rgb(c), a), BorderColor = new(Rgb(edge), 0.7f), BorderWidthBottom = 1, BorderWidthTop = 1, BorderWidthLeft = 1, BorderWidthRight = 1, CornerRadiusTopLeft = 6, CornerRadiusTopRight = 6, CornerRadiusBottomLeft = 6, CornerRadiusBottomRight = 6, ContentMarginTop = 9, ContentMarginBottom = 9, ContentMarginLeft = 18, ContentMarginRight = 18 };
        t.SetStylebox("normal", "Button", Box(0x14284a, 0.85f, 0x6a5a3c));
        t.SetStylebox("hover", "Button", Box(0x234272, 0.95f, 0xffc46a));
        t.SetStylebox("pressed", "Button", Box(0x0e1c36, 1, 0xffc46a));
        t.SetStylebox("focus", "Button", new StyleBoxEmpty());
        t.SetColor("font_color", "Button", new(1, 0.97f, 0.9f));
        return t;
    }

    private void Row(string name, Control c)
    {
        var row = new HBoxContainer();
        row.AddChild(new Label { Text = name, SizeFlagsHorizontal = SizeFlags.ExpandFill });
        c.CustomMinimumSize = new(250, 0);
        row.AddChild(c);
        options.AddChild(row);
    }
    private void Slide(string name, double min, double max, double step, double now, Action<double> set, Func<double, string> show)
    {
        var box = new HBoxContainer();
        var say = new Label { Text = show(now), CustomMinimumSize = new(58, 0), HorizontalAlignment = HorizontalAlignment.Right };
        var s = new HSlider { MinValue = min, MaxValue = max, Step = step, Value = now, SizeFlagsHorizontal = SizeFlags.ExpandFill, SizeFlagsVertical = SizeFlags.ShrinkCenter };
        s.ValueChanged += v => { set(v); say.Text = show(v); Done(); };
        box.AddChild(s);
        box.AddChild(say);
        Row(name, box);
    }
    private void Check(string name, bool now, Action<bool> set)
    {
        var c = new CheckButton { ButtonPressed = now, SizeFlagsHorizontal = SizeFlags.ShrinkEnd };
        c.Toggled += v => { set(v); Done(); };
        Row(name, c);
    }
    private void Done() { prefs.Save(); changed(); }
    private void Options()
    {
        var q = new OptionButton();
        foreach (var n in new[] { "Низкое", "Среднее", "Высокое" }) q.AddItem(n);
        q.Selected = prefs.Quality;
        q.ItemSelected += i => { prefs.Quality = (int)i; Done(); };
        Row("Качество (со следующего рейса)", q);
        Slide("Скорость мыши", 0.2, 3, 0.05, prefs.Sens, v => prefs.Sens = v, v => $"{v:0.00}");
        Slide("Угол обзора", 75, 115, 1, prefs.Fov, v => prefs.Fov = v, v => $"{v:0}°");
        Slide("Громкость", 0, 1, 0.05, prefs.Volume, v => prefs.Volume = v, v => $"{v * 100:0}%");
        Check("Полный экран", prefs.Full, v => prefs.Full = v);
        Check("Вертикальная синхронизация", prefs.Vsync, v => prefs.Vsync = v);
        Check("Показывать кадры", prefs.Fps, v => prefs.Fps = v);
    }

    public void Open(string head, string more, bool opts, params (string Name, Action Do)[] buttons)
    {
        title.Text = head;
        text.Text = more;
        options.Visible = opts;
        foreach (var c in list.GetChildren()) c.QueueFree();
        foreach (var (name, act) in buttons)
        {
            var b = new Button { Text = name };
            b.Pressed += act;
            list.AddChild(b);
        }
        back.Color = new(0.02f, 0.05f, 0.11f, buttons.Length == 0 ? 1 : 0.72f);
        Visible = true;
    }
}
