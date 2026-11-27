using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Colossal.UI.Binding;
using Game;
using Game.UI;
using ModButtonManager.Settings;

namespace ModButtonManager.Systems
{
    public partial class DockUISystem : UISystemBase
    {
        private const string Group = "modButtonManager";
        private static readonly Regex ButtonKey = new Regex(@"^[a-f0-9]{8}-[0-9]{1,4}$");
        private const int MaxGroups = 8;
        private const int MaxGroupNameLength = 24;
        private const int MaxButtonNameLength = 40;
        private const int MaxAnchorOffset = 20000;
        private const int MaxFolderLetters = 7;
        private const int DefaultFolderLetters = 5;
        public override GameMode gameMode => GameMode.Game;

        protected override void OnCreate()
        {
            base.OnCreate();
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "enabled", () => Mod.Settings?.EnableDock ?? false));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "grouping", () => (int)(Mod.Settings?.Grouping ?? ButtonGrouping.Combined)));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "direction", () => (int)(Mod.Settings?.Direction ?? DockDirection.Below)));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "leftDirection", () => (int)(Mod.Settings?.LeftDirection ?? DockDirection.Right)));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "rightDirection", () => (int)(Mod.Settings?.RightDirection ?? DockDirection.Left)));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "locked", () => Mod.Settings?.LockPositions ?? false));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "editVisibility", () => Mod.Settings?.EditButtonVisibility ?? false));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "showButtonCount", () => Mod.Settings?.ShowButtonCount ?? true));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "rows", () => Mod.Settings?.Rows ?? 1));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "x", () => Mod.Settings?.PositionX ?? 840));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "y", () => Mod.Settings?.PositionY ?? 85));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "leftX", () => Mod.Settings?.LeftPositionX ?? 10));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "leftY", () => Mod.Settings?.LeftPositionY ?? 85));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "rightX", () => Mod.Settings?.RightPositionX ?? 960));
            AddUpdateBinding(new GetterValueBinding<int>(Group, "rightY", () => Mod.Settings?.RightPositionY ?? 85));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "open", () => Mod.Settings?.CombinedOpen ?? false));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "leftOpen", () => Mod.Settings?.LeftOpen ?? false));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "rightOpen", () => Mod.Settings?.RightOpen ?? false));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "excluded", () => Mod.Settings?.ExcludedButtons ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "order", () => Mod.Settings?.ButtonOrder ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "leftOrder", () => Mod.Settings?.LeftButtonOrder ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "rightOrder", () => Mod.Settings?.RightButtonOrder ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "listView", () => Mod.Settings?.ListView ?? false));
            AddUpdateBinding(new GetterValueBinding<bool>(Group, "showActive", () => Mod.Settings?.ShowActiveIndicator ?? true));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "groupNames", () => Mod.Settings?.GroupNames ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "groupAssignments", () => Mod.Settings?.GroupAssignments ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "buttonNames", () => Mod.Settings?.ButtonNames ?? string.Empty));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "groupLabelLengths", () => Mod.Settings?.GroupLabelLengths ?? string.Empty));
            AddBinding(new TriggerBinding<int, int>(Group, "setGroupLetters", SetGroupLetters));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "anchor", () => FormatAnchor(
                Mod.Settings?.Anchor ?? -1, Mod.Settings?.AnchorOffsetX ?? 0, Mod.Settings?.AnchorOffsetY ?? 0)));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "leftAnchor", () => FormatAnchor(
                Mod.Settings?.LeftAnchor ?? -1, Mod.Settings?.LeftAnchorOffsetX ?? 0, Mod.Settings?.LeftAnchorOffsetY ?? 0)));
            AddUpdateBinding(new GetterValueBinding<string>(Group, "rightAnchor", () => FormatAnchor(
                Mod.Settings?.RightAnchor ?? -1, Mod.Settings?.RightAnchorOffsetX ?? 0, Mod.Settings?.RightAnchorOffsetY ?? 0)));
            AddBinding(new TriggerBinding<string, string>(Group, "anchorPosition", SaveAnchorPosition));
            AddBinding(new TriggerBinding<string>(Group, "addGroup", AddGroup));
            AddBinding(new TriggerBinding<int, string>(Group, "renameGroup", RenameGroup));
            AddBinding(new TriggerBinding<int>(Group, "removeGroup", RemoveGroup));
            AddBinding(new TriggerBinding<string, int>(Group, "assignGroup", AssignGroup));
            AddBinding(new TriggerBinding<string, string>(Group, "renameButton", RenameButton));
            AddBinding(new TriggerBinding<string, string>(Group, "saveOrder", SaveOrder));
            AddBinding(new TriggerBinding<string, string>(Group, "setOption", SetOption));
            AddBinding(new TriggerBinding<int, int>(Group, "position", SavePosition));
            AddBinding(new TriggerBinding<int, int>(Group, "positionLeft", (x, y) => SaveSidePosition(true, x, y)));
            AddBinding(new TriggerBinding<int, int>(Group, "positionRight", (x, y) => SaveSidePosition(false, x, y)));
            AddBinding(new TriggerBinding<string, bool>(Group, "include", IncludeButton));
            AddBinding(new TriggerBinding(Group, "reset", () =>
            {
                if (Mod.Settings == null) return;
                Mod.Settings.SetDefaults();
                Mod.Settings.ApplyAndSave();
            }));
        }

        private static int Clamp(int value, int min, int max) => Math.Max(min, Math.Min(max, value));

        private static void SetOption(string key, string value)
        {
            var settings = Mod.Settings;
            if (settings == null) return;
            if (key == "enabled" && bool.TryParse(value, out bool enabled)) settings.EnableDock = enabled;
            else if (key == "open" && bool.TryParse(value, out bool open)) settings.CombinedOpen = open;
            else if (key == "leftOpen" && bool.TryParse(value, out bool leftOpen)) settings.LeftOpen = leftOpen;
            else if (key == "rightOpen" && bool.TryParse(value, out bool rightOpen)) settings.RightOpen = rightOpen;
            else if (key == "grouping" && int.TryParse(value, out int grouping) && grouping >= 0 && grouping <= 1)
                settings.Grouping = (ButtonGrouping)grouping;
            else if (key == "direction" && int.TryParse(value, out int direction) && direction >= 0 && direction <= 3)
                settings.Direction = (DockDirection)direction;
            else if (key == "leftDirection" && int.TryParse(value, out int leftDirection) && leftDirection >= 0 && leftDirection <= 3)
                settings.LeftDirection = (DockDirection)leftDirection;
            else if (key == "rightDirection" && int.TryParse(value, out int rightDirection) && rightDirection >= 0 && rightDirection <= 3)
                settings.RightDirection = (DockDirection)rightDirection;
            else if (key == "locked" && bool.TryParse(value, out bool locked)) settings.LockPositions = locked;
            else if (key == "editVisibility" && bool.TryParse(value, out bool editVisibility)) settings.EditButtonVisibility = editVisibility;
            else if (key == "showButtonCount" && bool.TryParse(value, out bool showButtonCount)) settings.ShowButtonCount = showButtonCount;
            else if (key == "rows" && int.TryParse(value, out int rows) && rows >= 1 && rows <= 10) settings.Rows = rows;
            else if (key == "listView" && bool.TryParse(value, out bool listView)) settings.ListView = listView;
            else if (key == "showActive" && bool.TryParse(value, out bool showActive)) settings.ShowActiveIndicator = showActive;
            else return;
            settings.ApplyAndSave();
        }

        private static void SavePosition(int x, int y)
        {
            if (Mod.Settings == null || Mod.Settings.LockPositions) return;
            Mod.Settings.PositionX = Clamp(x, 0, 1000);
            Mod.Settings.PositionY = Clamp(y, 0, 1000);
            Mod.Settings.ApplyAndSave();
        }

        private static void SaveSidePosition(bool left, int x, int y)
        {
            if (Mod.Settings == null || Mod.Settings.LockPositions) return;
            if (left)
            {
                Mod.Settings.LeftPositionX = Clamp(x, 0, 1000);
                Mod.Settings.LeftPositionY = Clamp(y, 0, 1000);
            }
            else
            {
                Mod.Settings.RightPositionX = Clamp(x, 0, 1000);
                Mod.Settings.RightPositionY = Clamp(y, 0, 1000);
            }
            Mod.Settings.ApplyAndSave();
        }

        private static string FormatAnchor(int corner, int x, int y)
            => corner < 0 || corner > 3 ? string.Empty : $"{corner},{x},{y}";

        // value: "corner,offsetX,offsetY,perMilleX,perMilleY"
        private static void SaveAnchorPosition(string side, string value)
        {
            var settings = Mod.Settings;
            if (settings == null || settings.LockPositions || value == null) return;
            var parts = value.Split(',');
            if (parts.Length != 5) return;
            var numbers = new int[5];
            for (int i = 0; i < 5; i++) if (!int.TryParse(parts[i], out numbers[i])) return;
            int corner = numbers[0];
            if (corner < 0 || corner > 3) return;
            int x = Clamp(numbers[1], 0, MaxAnchorOffset), y = Clamp(numbers[2], 0, MaxAnchorOffset);
            int px = Clamp(numbers[3], 0, 1000), py = Clamp(numbers[4], 0, 1000);
            if (side == "all")
            {
                settings.Anchor = corner; settings.AnchorOffsetX = x; settings.AnchorOffsetY = y;
                settings.PositionX = px; settings.PositionY = py;
            }
            else if (side == "left")
            {
                settings.LeftAnchor = corner; settings.LeftAnchorOffsetX = x; settings.LeftAnchorOffsetY = y;
                settings.LeftPositionX = px; settings.LeftPositionY = py;
            }
            else if (side == "right")
            {
                settings.RightAnchor = corner; settings.RightAnchorOffsetX = x; settings.RightAnchorOffsetY = y;
                settings.RightPositionX = px; settings.RightPositionY = py;
            }
            else return;
            settings.ApplyAndSave();
        }

        private static string CleanName(string value, int maximum)
        {
            if (value == null) return string.Empty;
            var chars = value.Where(c => c != '|' && c != '=' && !char.IsControl(c)).ToArray();
            var name = new string(chars).Trim();
            return name.Length > maximum ? name.Substring(0, maximum).TrimEnd() : name;
        }

        private static List<string> ReadGroups(Setting settings)
            => (settings.GroupNames ?? string.Empty).Split('|').Where(name => name.Length > 0).ToList();

        private static List<int> ReadLetters(Setting settings, int count)
        {
            var parts = (settings.GroupLabelLengths ?? string.Empty).Split('|');
            var result = new List<int>(count);
            for (int i = 0; i < count; i++)
                result.Add(i < parts.Length && int.TryParse(parts[i], out int value)
                    ? Clamp(value, 0, MaxFolderLetters) : DefaultFolderLetters);
            return result;
        }

        private static void SetGroupLetters(int index, int letters)
        {
            var settings = Mod.Settings;
            if (settings == null) return;
            int count = ReadGroups(settings).Count;
            if (index < 0 || index >= count) return;
            var values = ReadLetters(settings, count);
            values[index] = Clamp(letters, 0, MaxFolderLetters);
            settings.GroupLabelLengths = string.Join("|", values);
            settings.ApplyAndSave();
        }

        private static Dictionary<string, string> ReadMap(string value)
        {
            var map = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var entry in (value ?? string.Empty).Split('|'))
            {
                int split = entry.IndexOf('=');
                if (split <= 0) continue;
                var key = entry.Substring(0, split);
                if (ButtonKey.IsMatch(key)) map[key] = entry.Substring(split + 1);
            }
            return map;
        }

        private static string WriteMap(Dictionary<string, string> map)
            => string.Join("|", map.OrderBy(pair => pair.Key, StringComparer.Ordinal).Select(pair => pair.Key + "=" + pair.Value));

        private static void AddGroup(string name)
        {
            var settings = Mod.Settings;
            if (settings == null) return;
            var groups = ReadGroups(settings);
            name = CleanName(name, MaxGroupNameLength);
            if (name.Length == 0 || groups.Count >= MaxGroups) return;
            var letters = ReadLetters(settings, groups.Count);
            letters.Add(DefaultFolderLetters);
            settings.GroupLabelLengths = string.Join("|", letters);
            groups.Add(name);
            settings.GroupNames = string.Join("|", groups);
            settings.ApplyAndSave();
        }

        private static void RenameGroup(int index, string name)
        {
            var settings = Mod.Settings;
            if (settings == null) return;
            var groups = ReadGroups(settings);
            name = CleanName(name, MaxGroupNameLength);
            if (index < 0 || index >= groups.Count || name.Length == 0) return;
            groups[index] = name;
            settings.GroupNames = string.Join("|", groups);
            settings.ApplyAndSave();
        }

        private static void RemoveGroup(int index)
        {
            var settings = Mod.Settings;
            if (settings == null) return;
            var groups = ReadGroups(settings);
            if (index < 0 || index >= groups.Count) return;
            var letters = ReadLetters(settings, groups.Count);
            letters.RemoveAt(index);
            settings.GroupLabelLengths = string.Join("|", letters);
            groups.RemoveAt(index);
            var assignments = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var pair in ReadMap(settings.GroupAssignments))
            {
                if (!int.TryParse(pair.Value, out int group) || group == index) continue;
                assignments[pair.Key] = (group > index ? group - 1 : group).ToString();
            }
            settings.GroupNames = string.Join("|", groups);
            settings.GroupAssignments = WriteMap(assignments);
            settings.ApplyAndSave();
        }

        private static void AssignGroup(string key, int index)
        {
            var settings = Mod.Settings;
            if (settings == null || key == null || !ButtonKey.IsMatch(key)) return;
            var assignments = ReadMap(settings.GroupAssignments);
            if (index < 0 || index >= ReadGroups(settings).Count) assignments.Remove(key);
            else assignments[key] = index.ToString();
            settings.GroupAssignments = WriteMap(assignments);
            settings.ApplyAndSave();
        }

        private static void RenameButton(string key, string name)
        {
            var settings = Mod.Settings;
            if (settings == null || key == null || !ButtonKey.IsMatch(key)) return;
            var names = ReadMap(settings.ButtonNames);
            name = CleanName(name, MaxButtonNameLength);
            if (name.Length == 0) names.Remove(key); else names[key] = name;
            settings.ButtonNames = WriteMap(names);
            settings.ApplyAndSave();
        }

        private static void SaveOrder(string side, string value)
        {
            var settings = Mod.Settings;
            if (settings == null || value == null || value.Length > 262144) return;
            var order = string.Join("|", value.Split('|').Where(id => ButtonKey.IsMatch(id)).Distinct(StringComparer.Ordinal));
            if (side == "all") settings.ButtonOrder = order;
            else if (side == "left") settings.LeftButtonOrder = order;
            else if (side == "right") settings.RightButtonOrder = order;
            else return;
            settings.ApplyAndSave();
        }

        private static void IncludeButton(string key, bool include)
        {
            if (Mod.Settings == null || key == null || !ButtonKey.IsMatch(key)) return;
            var excluded = new HashSet<string>((Mod.Settings.ExcludedButtons ?? string.Empty)
                .Split('|').Where(id => ButtonKey.IsMatch(id)), StringComparer.Ordinal);
            if (include) excluded.Remove(key); else excluded.Add(key);
            Mod.Settings.ExcludedButtons = string.Join("|", excluded.OrderBy(id => id, StringComparer.Ordinal));
            Mod.Settings.ApplyAndSave();
        }
    }
}
