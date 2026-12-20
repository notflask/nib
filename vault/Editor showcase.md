---
status: active
tags: editor
---

# Editor showcase

## 1. Foundation

### 1.1 Layout

- `~/.config/nvim`: the config root folder
  - `init.lua`: enables `vim.loader` for faster startup
    1. `.craftzdog.utils`, assigned to the global `Craftzdog`
    2. `craftzdog.pluigns`
- Folds come from **Treesitter**, with `foldlevel` **99**.

### 1.3 Look of the buffer

- **Hybrid** line numbers: `number` + `relativenumber` **on**, so the cursor line shows its real number.
- `cursorline` **on**. Tables stay aligned:

| Keys          | Action                    |
| ------------- | ------------------------- |
| `<leader>dv`  | Toggles the diff view     |
| `<leader>dh`  | Shows the file's history  |

Unlabelled block, language guessed:

```
fn main() {
    let mut n = 3;
    println!("{}", n);
}
```
