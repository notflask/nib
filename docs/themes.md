# Custom themes

Open **Settings → Themes → New theme…**. Choose a light or dark starting palette and edit the swatches. The whole window previews changes. Save selects the theme. Cancel or Escape discards the draft.

Select a custom card and choose **Edit theme…** to change it, duplicate it or delete it. Duplicate opens a separate draft. Export copies one JSON object. To share it with another installation, open the editor there, choose **Import…**, paste the object, then choose **Preview import** and **Save**.

```json
{
  "name": "Midnight",
  "base": "dark",
  "bg": "#1e1e2e", "bg2": "#181825", "raised": "#313244",
  "fg": "#cdd6f4", "accent": "#cba6f7", "selection": "#89b4fa",
  "blue": "#89b4fa", "green": "#a6e3a1", "yellow": "#f9e2af",
  "purple": "#cba6f7", "pink": "#f5c2e7",
  "active": "#89b4fa", "hold": "#f9e2af", "done": "#a6e3a1", "dropped": "#f38ba8"
}
```

Use exactly these fields. Give the theme a nonblank name of up to 48 characters. Set `base` to `light` or `dark`. Colours must be six-digit hex strings with a leading #. The app adds selection opacity. Paper uses `bg`, the sidebar and list use `bg2`, and popovers use `raised`. The five named colours control tags. The last four control note status. Check text contrast on all three surfaces before saving.
