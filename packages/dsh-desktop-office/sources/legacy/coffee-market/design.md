# 中国现制咖啡市场调研报告

## 版式与执行

以公开披露为基础的 2024 年市场研究：品牌网络、同店表现、消费场景与门店贡献，7 页报告及来源索引。

调用 office_template 准备原生 Word 工作副本和参考输入。加载统一 office 技能与 load_workspace_dependencies 提供的安装级 Python，使用 office_template_write 按段落 ID 填写当前材料，保留原生标题、表格和页码；需要额外结构检查时使用 python-docx。加载 office 后，在下一步使用 document_render 渲染最终文件并逐页核对，再用 present 交付。

基础流程 office（Word），业务方法 research-writer。7 页 A4 研究报告，正文与表格为原生 Word 内容；4 张图表为随包 PNG。资料截至 2025-04-15，研究对象为 2024 年度。企业公开披露、分析判断和假设测算分别标识，来源链接列在末页。迁移到新行业时，替换正文事实、来源和匹配的图表资产；图表须与新数据一致。
