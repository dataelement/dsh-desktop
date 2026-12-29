# 设计方案

功能改动需要设计方案时，把方案放在这个目录。

- 文件名使用 kebab-case，例如 `mobile-pairing-pin-design.zh.md`。
- 方案写清要改的行为、进程边界、失败后的数据恢复，以及和现行契约的差异。
- 方案落地后保留原文，不改写成事后验收记录。验收和升级过程放到 `docs/history/`，用例放到 `docs/cases/`。
