# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

## [2.0.0](///compare/v1.5.0...v2.0.0) (2026-11-29)

### Features

* **blueprint:** 新增蓝图创建、图片导入与生产统计能力
* **building:** 支持建筑堆叠、配方修改、物流配置及多选编辑
* **belt:** 支持转角、坡度、滚转、续建、汇入、节点插入与跨纬度拆组 78e66fa
* **inserter:** 完善分拣器模型、滚动箭头与实体幽灵预览 cc5b0e3
* **camera:** 新增键鼠操作设置与触屏手势 a7283b9
* **model:** 支持 KTX2 内嵌纹理、离线模型包和本地缓存 b25a7a0
* **preview:** 新增增量预览、批量删除和统计公开 API 56ce42a
* **ui:** 新增教程、动态更新日志和 Service Worker 更新提示 bede0d4

### Bug Fixes

* **blueprint:** 修复时间戳精度丢失与建筑 tilt 异常 12620d8
* **belt:** 修复接头缝隙、货物动画与姿态连续性问题 5ef6b43
* **input:** 修复窗口失焦及右键菜单导致按键状态卡住 e7061dc

## [1.5.0](///compare/v1.3.0...v1.5.0) (2026-11-03)


### Features

* **building:** 新增建筑多选能力，默认主题改为 editor ac4bf42
* **building:** 新增建筑模型与变换数据，更新四向分流器和流速监测器位置 4d66780
* **camera:** 修改自由视角，新增大气星空 da51f13
* **glb:** 新增外部 GLB 建筑模型渲染支持 5066f72
* **item:** 新增物品「黑雾引力透镜」，重新分布物品、配方、建筑、科技栏 3f05a87
* **logistics:** 新增物品全息信标，增加物流塔修改，修复配方栏重叠 713bc79
* **logistics:** 支持物流塔配置修改 7a7cf0f
* **model:** 新增高级功能，支持自定义开关模型状态 77c7f1c
* **phase-a:** A 阶段实施 d8e1b39
* **planet:** 星球网格支持按相机距离切换 LOD 8b9a1e9
* **production:** 新增蓝图生产统计列表，修复物品栏物品位置，修改生产模式逻辑 aeaede1
* **texture:** 新增贴图并外置贴图文件（未压缩或合入模型） 6551389


### Bug Fixes

* **building:** 建筑模型贴图增加兜底机制 163f897
* **camera:** 恢复构建并适配合并后的相机模型 14b7cf1
* **model:** 优化模型方位大小等 359a9b6

## [1.4.0](///compare/v1.3.0...v1.4.0) (2026-11-03)

### Features

* **building:** 新增建筑多选能力，默认主题改为 editor ac4bf42
* **building:** 新增建筑模型与变换数据，更新四向分流器和流速监测器位置 4d66780
* **camera:** 修改自由视角，新增大气星空 da51f13
* **glb:** 新增外部 GLB 建筑模型渲染支持 5066f72
* **item:** 新增物品「黑雾引力透镜」，重新分布物品、配方、建筑、科技栏 3f05a87
* **logistics:** 新增物品全息信标，增加物流塔修改，修复配方栏重叠 713bc79
* **logistics:** 支持物流塔配置修改 7a7cf0f
* **model:** 新增高级功能，支持自定义开关模型状态 77c7f1c
* **phase-a:** A 阶段实施 d8e1b39
* **planet:** 星球网格支持按相机距离切换 LOD 8b9a1e9
* **production:** 新增蓝图生产统计列表，修复物品栏物品位置，修改生产模式逻辑 aeaede1
* **texture:** 新增贴图并外置贴图文件（未压缩或合入模型） 6551389

### Bug Fixes

* **building:** 建筑模型贴图增加兜底机制 163f897
* **camera:** 恢复构建并适配合并后的相机模型 14b7cf1
* **model:** 优化模型方位大小等 359a9b6

## [1.3.0](///compare/v1.0.0...v1.3.0) (2026-09-18)

### Features

* **building:** 支持建筑升降级 48c8f51
* **foundation:** 支持显示地基 e115459
* **icon:** 更换图标二 780468f
* **icon:** 更换图标一 dd557e4
* **icon:** 更新图标四 1fd6454
* **recipe:** 支持修改配方中的生产模式 470b5c5

### Bug Fixes

* **icon:** 更换图标三 33225ae

## [1.0.0](///compare/9344f821b8dcd3d3f53759c7eb06b2c57e55b986...v1.0.0) (2026-09-14)

### Features

* **blueprint:** 完成新蓝图支持与蓝图编辑功能 043bf43
* **blueprint:** 支持新蓝图（遗留问题：分拣器显示异常） 9344f82
* **building:** 新增删除蓝图中建筑功能 9e3fc21

### Bug Fixes

* **ui:** 修改列表页面文字换行 48b9d49
