# 荧光酶活性筛选与批次质控

## 版式与执行

3 批次、288 个模拟孔位；剂量响应、技术重复 CV、跨批次统计与三板热力图。4 张工作表。

调用 office_template 准备原生 Excel 工作副本和参考输入。加载统一 office 技能与 load_workspace_dependencies 提供的安装级 Python，使用 openpyxl 或 XlsxWriter 修改数据和图表，保留原生工作表、公式与样式。加载 office 后，在下一步使用 document_recalculate 重算公式、document_render 渲染最终文件，核对数值与打印布局，再用 present 交付。

基础流程 office（Excel），业务方法 dataset-health-audit、data-viz-gen。inputs/bio.json 为 3 个独立模拟批次，每批 96 孔，每剂量 8 个技术重复。先按本板空白与溶剂对照归一化，再计算三个批次均值的样本 SD（n=3）；技术重复用于评价板内稳定性。所有 288 孔保留，一处模拟偏差在 CV 与热力图中呈现。15% CV 为可调整的演示阈值。50% 区间公式先检查曲线方向，有回升时提示逐段复核。原始读数预览前 39 行；4 张原生图表和 3 板条件格式热力图可随数据更新。方法来源见工作簿。
