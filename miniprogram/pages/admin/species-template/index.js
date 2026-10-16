const resources = require("../../../services/resources");
const { generateSectionId } = require("../../../utils/section");
const layout = require("../../../utils/layout");

function createEmptySchema() {
  return {
    currentTab: "entry",
    entry: [],
    exit: [],
    daily: [],
  };
}

function withFieldIds(list = []) {
  return (list || []).filter(Boolean).map((item) => {
    const isSection =
      (item.nodeType && item.nodeType === "section") ||
      (item.type && `${item.type}`.toLowerCase() === "section");
    const baseKey =
      typeof item.key === "string" && item.key.trim() ? item.key.trim() : "";
    const idKey =
      typeof item.id === "string" && item.id.trim() ? item.id.trim() : "";
    if (isSection) {
      const sectionKey =
        baseKey || idKey || deriveSectionKeyFromLabel(item.label);
      return {
        ...item,
        nodeType: "section",
        type: "section",
        key: sectionKey,
        id:
          item.id ||
          `section_${sectionKey}_${Math.random().toString(36).slice(2, 6)}`,
      };
    }
    return {
      ...item,
      nodeType: "field",
      type: item.type || "text",
      sectionId:
        typeof item.sectionId === "string"
          ? item.sectionId.trim()
          : typeof item.groupId === "string"
          ? item.groupId.trim()
          : "",
      id:
        item.id ||
        `${baseKey || "field"}_${Math.random().toString(36).slice(2, 8)}`,
    };
  });
}

function deriveSpeciesKeyFromName(name = "") {
  return (name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 40);
}

function generateSpeciesKey(name = "") {
  const derived = deriveSpeciesKeyFromName(name);
  if (derived) return derived;
  const suffix = `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  return `species-${suffix}`;
}

function deriveSectionKeyFromLabel(label = "", templateMeta = null) {
  const speciesLabel =
    (templateMeta && (templateMeta.speciesName || templateMeta.name)) || "";
  return generateSectionId(speciesLabel, label || "分组");
}

function deriveFieldKeyFromLabel(label = "") {
  const base = (label || "").trim().toLowerCase();
  const slug = base
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/^_+|_+$/g, "");
  if (slug) return slug;
  return `field_${Date.now().toString(36)}`;
}

function isSectionNode(node) {
  if (!node) return false;
  if (node.nodeType === "section") return true;
  return (node.type || "").toLowerCase() === "section";
}

function normalizeSectionAssignments(list = []) {
  const keyMap = new Map();
  (list || []).forEach((item) => {
    if (!item || !isSectionNode(item)) return;
    const key = (item.key || item.id || "").trim();
    if (key) {
      if (item.id) keyMap.set(item.id, key);
      keyMap.set(key, key);
    }
  });
  return (list || []).map((item) => {
    if (!item || isSectionNode(item)) return item;
    const raw = typeof item.sectionId === "string" ? item.sectionId.trim() : "";
    if (!raw) return item;
    const mapped = keyMap.get(raw);
    if (mapped && mapped !== raw) {
      return { ...item, sectionId: mapped };
    }
    return item;
  });
}

function countRenderableFields(list = []) {
  return (list || []).filter((item) => item && !isSectionNode(item)).length;
}

function countSections(list = []) {
  return (list || []).filter((item) => item && isSectionNode(item)).length;
}

function computeSchemaCounts(draft = createEmptySchema()) {
  return {
    entry: countSections(draft.entry),
    exit: countSections(draft.exit),
    daily: countSections(draft.daily),
  };
}

function deriveCountsFromTemplate(template, draft) {
  if (template && template.counts) {
    const { entry, exit, daily } = template.counts;
    if (
      Number.isFinite(entry) &&
      Number.isFinite(exit) &&
      Number.isFinite(daily)
    ) {
      return {
        entry: Number(entry),
        exit: Number(exit),
        daily: Number(daily),
      };
    }
  }
  return computeSchemaCounts(draft);
}

function decorateFieldList(list = []) {
  return (list || []).map((item) => {
    if (isSectionNode(item)) return item;
    return {
      ...item,
      displayTypeLabel: getInputTypeLabel(item.type),
      displayValueTypeLabel: getValueTypeLabel(item.valueType || item.type),
    };
  });
}

function computeGroupOverview(list = []) {
  const groups = [];
  const fields = [];
  const countMap = {};
  (list || []).forEach((item) => {
    if (!item) return;
    if (isSectionNode(item)) {
      groups.push(item);
      return;
    }
    fields.push(item);
    const sectionKey =
      item.sectionId && item.sectionId.trim()
        ? item.sectionId.trim()
        : "__ungrouped";
    countMap[sectionKey] = (countMap[sectionKey] || 0) + 1;
  });
  const cards = groups.map((section) => {
    const key = section.key || section.id || "";
    return {
      id: section.id || section.key || key,
      key,
      label: section.label || key || "未命名记录表",
      description: section.description || "",
      count: countMap[key] || 0,
      isUngrouped: false,
    };
  });
  cards.push({
    id: "__ungrouped",
    key: "",
    label: "未分组字段",
    description: "暂未加入记录表的字段",
    count: countMap.__ungrouped || 0,
    isUngrouped: true,
  });
  return {
    cards,
    total: fields.length,
  };
}

function extractFieldsForGroup(list = [], groupKey = "") {
  const normalizedKey = groupKey ? groupKey.trim() : "";
  return (list || []).filter((item) => {
    if (!item || isSectionNode(item)) return false;
    const key =
      item.sectionId && item.sectionId.trim() ? item.sectionId.trim() : "";
    return normalizedKey ? key === normalizedKey : !key;
  });
}

function resolveGroupLabel(cards = [], key = "") {
  const target = (cards || []).find((item) => (item.key || "") === (key || ""));
  if (target) {
    return target.label || "未分组字段";
  }
  if (!key) return "未分组字段";
  return "未命名记录表";
}

const SECTION_META = {
  entry: { name: "进栏字段" },
  exit: { name: "出栏字段" },
  daily: { name: "日常记录" },
};

const FIELD_ITEM_HEIGHT_RPX = 150;
let FIELD_ITEM_HEIGHT_PX = 84;
try {
  const info = wx.getSystemInfoSync();
  if (info && info.windowWidth) {
    FIELD_ITEM_HEIGHT_PX = Math.max(
      70,
      Math.round((FIELD_ITEM_HEIGHT_RPX / 750) * info.windowWidth)
    );
  }
} catch (err) {
  FIELD_ITEM_HEIGHT_PX = 84;
}

const VALUE_TYPE_OPTIONS = [
  { value: "text", label: "文本" },
  { value: "textarea", label: "多行文本" },
  { value: "number", label: "数字" },
  { value: "integer", label: "整数" },
  { value: "decimal", label: "小数" },
  { value: "date", label: "日期" },
  { value: "time", label: "时间" },
  { value: "picker", label: "选项" },
  { value: "boolean", label: "是/否" },
];

const INPUT_TYPE_OPTIONS = [
  { value: "text", label: "单行文本" },
  { value: "textarea", label: "多行文本" },
  { value: "number", label: "数字输入" },
  { value: "digit", label: "整数输入" },
  { value: "date", label: "日期选择" },
  { value: "time", label: "时间选择" },
  { value: "picker", label: "下拉选择" },
  { value: "switch", label: "开关" },
];

function getValueTypeLabel(value) {
  const option = VALUE_TYPE_OPTIONS.find((item) => item.value === value);
  return option ? option.label : "文本";
}

function getInputTypeLabel(value) {
  const option = INPUT_TYPE_OPTIONS.find((item) => item.value === value);
  return option ? option.label : "单行文本";
}

Page({
  data: {
    loading: true,
    saving: false,
    deletingId: "",
    categoryList: [],
    categoryTemplates: {},
    speciesTemplates: [],
    filteredSpeciesTemplates: [],
    activeCategoryId: "",
    activeTemplateScope: "",
    activeTemplateMeta: null,
    activeSpeciesTemplateId: "",
    activeSpeciesChipId: "",
    schemaDraft: createEmptySchema(),
    activeSection: "",
    activeSectionTitle: "",
    sectionFields: [],
    sectionFieldsRaw: [],
    activeSectionMap: {},
    groupCards: [],
    activeGroupId: "",
    groupDrawerVisible: false,
    groupDrawerTitle: "",
    groupDrawerCount: 0,
    fieldDragId: "",
    fieldItemHeight: FIELD_ITEM_HEIGHT_PX,
    fieldItemHeightRpx: FIELD_ITEM_HEIGHT_RPX,
    schemaCounts: computeSchemaCounts(createEmptySchema()),
    activeSectionCount: 0,
    fieldModalVisible: false,
    fieldModalTab: "entry",
    fieldModalForm: {
      id: "",
      key: "",
      label: "",
      placeholder: "",
      required: false,
      type: "text",
      valueType: "text",
      defaultValue: "",
      sectionId: "",
    },
    fieldModalValueTypeLabel: "文本",
    fieldModalInputTypeLabel: "单行文本",
    valueTypeOptions: VALUE_TYPE_OPTIONS,
    inputTypeOptions: INPUT_TYPE_OPTIONS,
    valueTypeIndex: 0,
    inputTypeIndex: 0,
    fieldGroupOptions: [],
    fieldGroupIndex: 0,
    templateInfoModalVisible: false,
    templateInfoMode: "edit",
    templateInfoScope: "category",
    templateInfoForm: {
      id: "",
      name: "",
      description: "",
      categoryId: "",
      speciesName: "",
      speciesKey: "",
    },
    templateInfoCategoryIndex: 0,
    templateInfoSchema: createEmptySchema(),
    previewCollapsed: true,
    groupModalVisible: false,
    groupModalTab: "entry",
    groupModalForm: {
      id: "",
      label: "",
      description: "",
    },
    popupHeights: layout.getPopupHeights(),
  },

  onLoad() {
    this.bootstrap();
  },

  async bootstrap() {
    this.setData({ loading: true });
    try {
      await Promise.all([this.loadMeta(true), this.loadSpeciesTemplates()]);
      this.initializeActiveTemplate();
    } catch (err) {
      console.warn("bootstrap species template page failed", err);
      wx.showToast({ title: "加载失败", icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadMeta(force = false) {
    try {
      const meta = await resources.getSpeciesMeta(force);
      const categories = Array.isArray(meta.categories) ? meta.categories : [];
      const templates = {};
      (meta.categoryTemplates || []).forEach((item) => {
        if (!item || !item.categoryId) return;
        templates[item.categoryId] = {
          ...item,
          scope: "category",
          categoryId: item.categoryId,
          counts: item.counts || {
            entry: (item.entrySchema || []).length,
            exit: (item.exitSchema || []).length,
            daily: (item.dailySchema || []).length,
          },
        };
      });
      const activeCategoryId =
        this.data.activeCategoryId || (categories[0] ? categories[0].id : "");
      this.setData({
        categoryList: categories,
        categoryTemplates: templates,
        activeCategoryId,
      });
      this.syncFilteredSpeciesTemplates(activeCategoryId);
    } catch (err) {
      console.warn("load meta failed", err);
      this.setData({
        categoryList: [],
        categoryTemplates: {},
        filteredSpeciesTemplates: [],
      });
    }
  },

  async loadSpeciesTemplates(options = {}) {
    try {
      const categoryMap = (this.data.categoryList || []).reduce((acc, item) => {
        if (item && item.id) acc[item.id] = item.name || "";
        return acc;
      }, {});
      const res = await resources.listSpeciesTemplates({ scope: "species" });
      const list = Array.isArray(res.list) ? res.list : [];
      const normalized = list.map((item) => {
        const entrySchema = withFieldIds(item.entrySchema);
        const exitSchema = withFieldIds(item.exitSchema);
        const dailySchema = withFieldIds(item.dailySchema);
        return {
          ...item,
          scope: "species",
          categoryName: categoryMap[item.categoryId] || "",
          previewSchema: {
            currentTab: "entry",
            entry: entrySchema,
            exit: exitSchema,
            daily: dailySchema,
          },
          counts: {
            entry: entrySchema.length,
            exit: exitSchema.length,
            daily: dailySchema.length,
          },
        };
      });
      this.setData({ speciesTemplates: normalized }, () => {
        this.syncFilteredSpeciesTemplates(this.data.activeCategoryId);
      });
      if (
        this.data.activeTemplateScope === "species" &&
        this.data.activeSpeciesTemplateId
      ) {
        const current = normalized.find(
          (item) =>
            item._id === this.data.activeSpeciesTemplateId ||
            item.id === this.data.activeSpeciesTemplateId
        );
        if (current) {
          this.setActiveTemplate(
            "species",
            current,
            options.restoreOptions || {}
          );
        }
      }
    } catch (err) {
      console.warn("load species templates failed", err);
      this.setData({ speciesTemplates: [], filteredSpeciesTemplates: [] });
    }
  },

  syncFilteredSpeciesTemplates(categoryId) {
    const targetCategory = categoryId || this.data.activeCategoryId;
    const filtered = (this.data.speciesTemplates || []).filter(
      (item) => item && item.categoryId === targetCategory
    );
    const activeStillVisible = filtered.some(
      (item) =>
        item &&
        (item._id === this.data.activeSpeciesChipId ||
          item.id === this.data.activeSpeciesChipId)
    );
    const update = { filteredSpeciesTemplates: filtered };
    if (this.data.activeSpeciesChipId && !activeStillVisible) {
      update.activeSpeciesChipId = "";
    }
    this.setData(update);
  },

  initializeActiveTemplate() {
    const categoryTemplate =
      this.data.categoryTemplates[this.data.activeCategoryId];
    if (categoryTemplate) {
      this.setActiveTemplate("category", categoryTemplate);
      return;
    }
    if (this.data.speciesTemplates.length) {
      this.setActiveTemplate("species", this.data.speciesTemplates[0]);
    }
  },

  onCategoryTap(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id || id === this.data.activeCategoryId) return;
    this.setActiveCategory(id);
  },

  setActiveCategory(categoryId, options = {}) {
    const template = this.data.categoryTemplates[categoryId];
    this.setData({
      activeCategoryId: categoryId,
      activeSpeciesChipId: "",
      activeSpeciesTemplateId: "",
    });
    this.syncFilteredSpeciesTemplates(categoryId);
    if (template) {
      this.setActiveTemplate("category", template, options);
    }
  },

  setActiveTemplate(scope, template, options = {}) {
    if (!template) {
      this.setData({
        activeTemplateScope: "",
        activeTemplateMeta: null,
        schemaDraft: createEmptySchema(),
        activeSection: "",
        activeSectionTitle: "",
        sectionFields: [],
        sectionFieldsRaw: [],
        activeSectionMap: {},
        groupCards: [],
        activeGroupId: "",
        groupDrawerVisible: false,
        groupDrawerTitle: "",
        groupDrawerCount: 0,
        activeSectionCount: 0,
        schemaCounts: computeSchemaCounts(createEmptySchema()),
        activeSpeciesTemplateId: "",
        activeSpeciesChipId: "",
      });
      return;
    }
    if (
      scope === "species" &&
      template.categoryId &&
      template.categoryId !== this.data.activeCategoryId
    ) {
      this.setData({ activeCategoryId: template.categoryId });
      this.syncFilteredSpeciesTemplates(template.categoryId);
    }
    const draft = this.buildSchemaDraft(template);
    const templateId = template._id || template.id || "";
    const schemaCounts = deriveCountsFromTemplate(template, draft);
    const nextState = {
      activeTemplateScope: scope,
      activeTemplateMeta: { ...template, scope, counts: schemaCounts },
      schemaDraft: draft,
      activeSection: "",
      activeSectionTitle: "",
      sectionFields: [],
      sectionFieldsRaw: [],
      activeSectionMap: {},
      groupCards: [],
      activeGroupId: "",
      groupDrawerVisible: false,
      groupDrawerTitle: "",
      groupDrawerCount: 0,
      activeSectionCount: 0,
      schemaCounts,
      activeSpeciesTemplateId: scope === "species" ? templateId : "",
      activeSpeciesChipId: scope === "species" ? templateId : "",
    };
    this.setData(
      {
        ...nextState,
        sectionFields: [],
        sectionFieldsRaw: [],
      },
      () => {
        if (options.restoreSection && draft[options.restoreSection]) {
          const tab = options.restoreSection;
          const title = SECTION_META[tab] ? SECTION_META[tab].name : "";
          const sectionFields = draft[tab] || [];
          this.setData(
            {
              activeSection: tab,
              activeSectionTitle: title,
              activeSectionCount: countRenderableFields(sectionFields),
            },
            () => {
              this.refreshSectionOverview(tab, { list: sectionFields });
              if (options.restoreDrawer && options.restoreGroup !== undefined) {
                setTimeout(() => {
                  this.openGroupDrawerByKey(options.restoreGroup || "");
                }, 0);
              }
            }
          );
        }
      }
    );
  },

  onSelectSpeciesTemplate(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id) return;
    const template = this.data.speciesTemplates.find(
      (item) => item._id === id || item.id === id
    );
    if (!template) return;
    this.setActiveTemplate("species", template);
  },

  onSpeciesChipTap(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id) {
      const template = this.data.categoryTemplates[this.data.activeCategoryId];
      if (template) {
        this.setActiveTemplate("category", template);
      }
      return;
    }
    const template = (this.data.speciesTemplates || []).find(
      (item) => item && (item._id === id || item.id === id)
    );
    if (template) {
      this.setActiveTemplate("species", template);
    }
  },

  onCreateSpeciesTemplate() {
    this.setData({
      templateInfoModalVisible: true,
      templateInfoMode: "create",
      templateInfoScope: "species",
      templateInfoForm: {
        id: "",
        name: "",
        description: "",
        categoryId: this.data.activeCategoryId,
        speciesName: "",
        speciesKey: "",
      },
      templateInfoSchema: this.buildSchemaDraft(
        this.data.categoryTemplates[this.data.activeCategoryId] ||
          createEmptySchema()
      ),
    });
  },

  onTogglePreview() {
    this.setData({ previewCollapsed: !this.data.previewCollapsed });
  },

  onEditTemplateInfo(e) {
    const { scope, id } = e.currentTarget.dataset || {};
    if (!scope) {
      this.editActiveTemplateInfo();
      return;
    }
    if (scope === "species") {
      const template = this.data.speciesTemplates.find(
        (item) => item._id === id || item.id === id
      );
      if (!template) return;
      this.openTemplateInfoModal("edit", template);
    } else {
      this.editActiveTemplateInfo();
    }
  },

  editActiveTemplateInfo() {
    if (!this.data.activeTemplateMeta) {
      wx.showToast({ title: "请选择模板", icon: "none" });
      return;
    }
    this.openTemplateInfoModal("edit", this.data.activeTemplateMeta);
  },

  openTemplateInfoModal(mode, template) {
    const scope = template && template.scope ? template.scope : "category";
    const form = {
      id: template ? template._id || template.id || "" : "",
      name: template ? template.name || "" : "",
      description: template ? template.description || "" : "",
      categoryId:
        template && template.categoryId
          ? template.categoryId
          : this.data.activeCategoryId,
      speciesName: template && template.speciesName ? template.speciesName : "",
      speciesKey: template && template.speciesKey ? template.speciesKey : "",
    };
    const categoryIndex = Math.max(
      0,
      this.data.categoryList.findIndex((cat) => cat.id === form.categoryId)
    );
    this.setData({
      templateInfoModalVisible: true,
      templateInfoMode: mode,
      templateInfoScope: scope,
      templateInfoForm: form,
      templateInfoCategoryIndex: categoryIndex,
      templateInfoSchema: template
        ? this.buildSchemaDraft(template)
        : this.buildSchemaDraft(
            this.data.categoryTemplates[form.categoryId] || createEmptySchema()
          ),
    });
  },

  closeTemplateInfoModal() {
    this.setData({ templateInfoModalVisible: false });
  },

  onTemplateInfoInput(e) {
    const { name } = e.currentTarget.dataset || {};
    if (!name) return;
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    const nextForm = { ...this.data.templateInfoForm, [name]: value };
    if (
      name === "speciesName" &&
      this.data.templateInfoScope === "species" &&
      this.data.templateInfoMode === "create"
    ) {
      nextForm.speciesKey = deriveSpeciesKeyFromName(value);
    }
    this.setData({ templateInfoForm: nextForm });
  },

  onTemplateInfoCategoryPick(e) {
    const index = Number(e.detail.value);
    const option = this.data.categoryList[index];
    if (!option) return;
    this.setData({
      templateInfoCategoryIndex: index,
      templateInfoForm: {
        ...this.data.templateInfoForm,
        categoryId: option.id,
      },
    });
  },

  async onSaveTemplateInfo() {
    const form = { ...this.data.templateInfoForm };
    form.name = form.name ? form.name.trim() : "";
    if (!form.name) {
      wx.showToast({ title: "请输入模板名称", icon: "none" });
      return;
    }
    form.description = form.description ? form.description.trim() : "";
    form.categoryId = form.categoryId || this.data.activeCategoryId || "";
    if (!form.categoryId) {
      wx.showToast({ title: "请选择所属大类", icon: "none" });
      return;
    }
    if (this.data.templateInfoScope === "species") {
      form.speciesName = form.speciesName ? form.speciesName.trim() : "";
      if (!form.speciesName) {
        wx.showToast({ title: "请输入物种名称", icon: "none" });
        return;
      }
      form.speciesKey = form.speciesKey ? form.speciesKey.trim() : "";
      if (!form.speciesKey) {
        form.speciesKey = generateSpeciesKey(form.speciesName);
      }
    } else {
      form.speciesName = form.speciesName ? form.speciesName.trim() : "";
      form.speciesKey = form.speciesKey ? form.speciesKey.trim() : "";
    }
    if (
      this.data.templateInfoScope === "species" &&
      (!form.speciesKey || !form.speciesKey.trim())
    ) {
      wx.showToast({ title: "无法生成物种标识", icon: "none" });
      return;
    }
    this.setData({ templateInfoForm: form, saving: true });
    try {
      if (
        this.data.templateInfoMode === "create" &&
        this.data.templateInfoScope === "species"
      ) {
        await this.createSpeciesTemplate(form);
      } else {
        await this.persistTemplateChanges(
          {
            name: form.name,
            description: form.description,
            speciesName: form.speciesName,
            speciesKey: form.speciesKey,
            categoryId: form.categoryId,
          },
          this.data.templateInfoSchema,
          form.id,
          this.data.templateInfoScope
        );
      }
      this.closeTemplateInfoModal();
      wx.showToast({ title: "已保存", icon: "success" });
    } catch (err) {
      console.warn("save template info failed", err);
      wx.showToast({
        title: err && err.message ? err.message : "保存失败",
        icon: "none",
      });
    } finally {
      this.setData({ saving: false });
    }
  },

  async createSpeciesTemplate(form) {
    const baseSchema = this.data.templateInfoSchema || createEmptySchema();
    const payload = {
      scope: "species",
      categoryId: form.categoryId || this.data.activeCategoryId,
      name: form.name.trim(),
      description: form.description ? form.description.trim() : "",
      speciesName: form.speciesName.trim(),
      speciesKey: form.speciesKey.trim(),
      entrySchema: this.stripRuntimeFields(baseSchema.entry),
      exitSchema: this.stripRuntimeFields(baseSchema.exit),
      dailySchema: this.stripRuntimeFields(baseSchema.daily),
    };
    const res = await resources.saveSpeciesTemplate(payload);
    await this.loadSpeciesTemplates();
    const newId = (res && (res._id || res.id)) || "";
    if (newId) {
      this.onSelectSpeciesTemplate({
        currentTarget: { dataset: { id: newId } },
      });
    }
  },

  async onDeleteSpeciesTemplate(e) {
    if (e && typeof e.stopPropagation === "function") {
      e.stopPropagation();
    }
    const { id, name } = e.currentTarget.dataset || {};
    if (!id || this.data.deletingId) return;
    wx.showModal({
      title: "删除确认",
      content: `确认删除「${name || "模板"}」吗？`,
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ deletingId: id });
        try {
          await resources.deleteSpeciesTemplate(id);
          await this.loadSpeciesTemplates();
          if (id === this.data.activeSpeciesTemplateId) {
            this.setActiveTemplate(
              "category",
              this.data.categoryTemplates[this.data.activeCategoryId]
            );
          }
          wx.showToast({ title: "已删除", icon: "success" });
        } catch (err) {
          console.warn("delete species template failed", err);
          wx.showToast({
            title: err && err.message ? err.message : "删除失败",
            icon: "none",
          });
        } finally {
          this.setData({ deletingId: "" });
        }
      },
    });
  },

  captureDrawerState() {
    return {
      section: this.data.activeSection || "",
      group: this.data.activeGroupId || "",
      drawerOpen: !!this.data.groupDrawerVisible,
    };
  },

  async persistTemplateChanges(
    patchMeta = null,
    schemaOverride = null,
    targetId = "",
    scopeOverride = "",
    options = {}
  ) {
    const { reload = true, skipOverlay = false } = options || {};
    const resolvedScope =
      scopeOverride ||
      (targetId
        ? "species"
        : this.data.activeTemplateMeta
        ? this.data.activeTemplateMeta.scope
        : "");
    let template = null;
    if (targetId && resolvedScope === "species") {
      template = this.data.speciesTemplates.find(
        (item) => item._id === targetId || item.id === targetId
      );
    } else if (!targetId) {
      template = this.data.activeTemplateMeta;
    }
    if (!template) {
      wx.showToast({ title: "请选择模板", icon: "none" });
      return;
    }
    const useOverlay = !skipOverlay;
    if (useOverlay) {
      this.setData({ saving: true });
    }
    const scope =
      resolvedScope || template.scope || this.data.activeTemplateScope;
    const schemaSource =
      schemaOverride ||
      (template === this.data.activeTemplateMeta
        ? this.data.schemaDraft
        : this.buildSchemaDraft(template));
    const nextCategoryId =
      (patchMeta && patchMeta.categoryId) ||
      template.categoryId ||
      this.data.activeCategoryId;
    const payload = {
      id: template._id || template.id || "",
      scope,
      categoryId: nextCategoryId,
      name:
        patchMeta && patchMeta.name !== undefined
          ? patchMeta.name
          : template.name,
      description:
        patchMeta && patchMeta.description !== undefined
          ? patchMeta.description
          : template.description || "",
      entrySchema: this.stripRuntimeFields(schemaSource.entry),
      exitSchema: this.stripRuntimeFields(schemaSource.exit),
      dailySchema: this.stripRuntimeFields(schemaSource.daily),
    };
    if (scope === "species") {
      payload.speciesName =
        patchMeta && patchMeta.speciesName !== undefined
          ? patchMeta.speciesName
          : template.speciesName || "";
      payload.speciesKey =
        patchMeta && patchMeta.speciesKey !== undefined
          ? patchMeta.speciesKey
          : template.speciesKey || "";
    }
    const targetIsActive =
      scope === "species"
        ? targetId
          ? targetId === this.data.activeSpeciesTemplateId
          : (template._id || template.id) === this.data.activeSpeciesTemplateId
        : true;
    const drawerState = this.captureDrawerState();
    const lastSection = drawerState.section;
    const restoreOptions = lastSection
      ? {
          restoreSection: lastSection,
          restoreGroup: drawerState.group,
          restoreDrawer: !!drawerState.drawerOpen,
        }
      : {};
    try {
      const res = await resources.saveSpeciesTemplate(payload);
      if (!reload) {
        return res;
      }
      if (scope === "category") {
        await this.loadMeta(true);
        this.setActiveCategory(payload.categoryId, restoreOptions);
      } else {
        await this.loadSpeciesTemplates({ restoreOptions });
        if (targetIsActive) {
          const id =
            (res && (res._id || res.id)) ||
            payload.id ||
            template._id ||
            template.id;
          if (id) {
            const nextTemplate = this.data.speciesTemplates.find(
              (item) => item && (item._id === id || item.id === id)
            );
            if (nextTemplate) {
              this.setActiveTemplate("species", nextTemplate, restoreOptions);
            }
          }
        }
      }
    } finally {
      if (useOverlay) {
        this.setData({ saving: false });
      }
    }
  },

  onToggleSection(e) {
    const { tab } = e.currentTarget.dataset || {};
    if (!tab || !this.data.activeTemplateMeta) return;
    const activeTab = this.data.activeSection === tab ? "" : tab;
    const title =
      activeTab && SECTION_META[activeTab] ? SECTION_META[activeTab].name : "";
    const fields = activeTab ? this.data.schemaDraft[activeTab] || [] : [];
    this.setData({
      activeSection: activeTab,
      activeSectionTitle: title,
      activeSectionCount: activeTab ? countRenderableFields(fields) : 0,
    });
    if (activeTab) {
      this.refreshSectionOverview(activeTab);
    } else {
      this.setData({
        sectionFields: [],
        sectionFieldsRaw: [],
        activeSectionMap: {},
        groupCards: [],
        activeGroupId: "",
        groupDrawerVisible: false,
        groupDrawerTitle: "",
        groupDrawerCount: 0,
      });
    }
  },

  refreshSectionOverview(tab, options = {}) {
    const sourceList = options.list;
    const list = Array.isArray(sourceList)
      ? sourceList
      : Array.isArray(this.data.schemaDraft[tab])
      ? this.data.schemaDraft[tab]
      : [];
    const overview = computeGroupOverview(list);
    const maintainDrawer =
      options.maintainDrawer &&
      this.data.groupDrawerVisible &&
      this.data.activeSection === tab;
    const update = {
      groupCards: overview.cards,
      activeSectionCount: overview.total,
    };
    if (maintainDrawer) {
      const fields = extractFieldsForGroup(list, this.data.activeGroupId);
      this.updateSectionFieldView(fields, list);
      update.groupDrawerTitle = resolveGroupLabel(
        overview.cards,
        this.data.activeGroupId
      );
      update.groupDrawerCount = fields.length;
    } else {
      update.groupDrawerVisible = false;
      update.activeGroupId = "";
      update.groupDrawerTitle = "";
      update.groupDrawerCount = 0;
      update.sectionFields = [];
      update.sectionFieldsRaw = [];
      update.activeSectionMap = this.buildSectionLabelMap(list);
    }
    this.setData(update);
  },

  onOpenGroupDrawer(e) {
    const { key, label } = e.currentTarget.dataset || {};
    if (this._groupTapLocked) return;
    if (!this.data.activeSection) return;
    const resolvedKey = key || "";
    if (
      this.data.groupDrawerVisible &&
      resolvedKey === this.data.activeGroupId &&
      !label
    ) {
      return;
    }
    this.openGroupDrawerByKey(resolvedKey, label);
  },

  openGroupDrawerByKey(groupKey = "", fallbackLabel = "") {
    if (!this.data.activeSection) return;
    const list = this.data.schemaDraft[this.data.activeSection] || [];
    const fields = extractFieldsForGroup(list, groupKey);
    this.updateSectionFieldView(fields, list);
    this.setData({
      groupDrawerVisible: true,
      activeGroupId: groupKey,
      groupDrawerTitle:
        fallbackLabel || resolveGroupLabel(this.data.groupCards, groupKey),
      groupDrawerCount: fields.length,
    });
  },

  closeGroupDrawer() {
    this.setData({
      groupDrawerVisible: false,
      activeGroupId: "",
      groupDrawerTitle: "",
      groupDrawerCount: 0,
      sectionFields: [],
      sectionFieldsRaw: [],
    });
  },

  onSectionAddField(e) {
    const tab = this.data.activeSection || "entry";
    if (!this.data.activeTemplateMeta) {
      wx.showToast({ title: "请先选择模板", icon: "none" });
      return;
    }
    const sectionId =
      e &&
      e.currentTarget &&
      e.currentTarget.dataset &&
      e.currentTarget.dataset.groupId
        ? e.currentTarget.dataset.groupId
        : "";
    this.openFieldModal(tab, {
      id: "",
      key: "",
      label: "",
      placeholder: "",
      required: false,
      type: "text",
      valueType: "text",
      defaultValue: "",
      sectionId: sectionId || "",
    });
  },

  onDrawerAddField() {
    if (!this.data.activeSection) {
      wx.showToast({ title: "请先选择区域", icon: "none" });
      return;
    }
    this.onSectionAddField({
      currentTarget: { dataset: { groupId: this.data.activeGroupId || "" } },
    });
  },

  onSectionAddGroup() {
    const tab = this.data.activeSection || "entry";
    if (!tab) {
      wx.showToast({ title: "请先选择区域", icon: "none" });
      return;
    }
    this.openGroupModal(tab);
  },

  onSectionEditGroup(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id || !this.data.activeSection) return;
    const list = this.data.schemaDraft[this.data.activeSection] || [];
    const target = list.find((item) => item.id === id && isSectionNode(item));
    if (!target) return;
    this.openGroupModal(this.data.activeSection, target);
  },

  onSectionDeleteGroup(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id || !this.data.activeSection) return;
    const list = this.data.schemaDraft[this.data.activeSection] || [];
    const target = list.find((item) => item.id === id && isSectionNode(item));
    if (!target) return;
    wx.showModal({
      title: "删除分组",
      content: "删除后该分组下的字段将变为未分组，确认删除？",
      success: (res) => {
        if (!res.confirm) return;
        const groupKey = target.key;
        this.applySchemaChange(this.data.activeSection, (nodes) =>
          nodes
            .filter((item) => item.id !== id)
            .map((item) =>
              !isSectionNode(item) && groupKey && item.sectionId === groupKey
                ? { ...item, sectionId: "" }
                : item
            )
        );
        this.persistTemplateChanges(null, null, "", "", {
          reload: false,
          skipOverlay: true,
        }).catch((err) => {
          console.warn("delete group failed", err);
          wx.showToast({ title: "删除失败", icon: "none" });
        });
      },
    });
  },

  openGroupModal(tab, group) {
    const form = group
      ? {
          id: group.id || group.key || "",
          label: group.label || "",
          description: group.description || "",
        }
      : {
          id: "",
          label: "",
          description: "",
        };
    this.setData({
      groupModalVisible: true,
      groupModalTab: tab,
      groupModalForm: form,
    });
  },

  closeGroupModal() {
    this.setData({ groupModalVisible: false });
  },

  onGroupModalInput(e) {
    const { name } = e.currentTarget.dataset || {};
    if (!name) return;
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    this.setData({
      groupModalForm: { ...this.data.groupModalForm, [name]: value },
    });
  },

  async onGroupModalSave() {
    const tab = this.data.groupModalTab || this.data.activeSection || "entry";
    if (!tab) {
      wx.showToast({ title: "请选择分组所属区域", icon: "none" });
      return;
    }
    const form = { ...this.data.groupModalForm };
    form.label = form.label ? form.label.trim() : "";
    if (!form.label) {
      wx.showToast({ title: "请输入分组标题", icon: "none" });
      return;
    }
    form.description = form.description ? form.description.trim() : "";
    let sectionKey = form.id && form.id.trim() ? form.id.trim() : "";
    if (!sectionKey) {
      sectionKey = deriveSectionKeyFromLabel(
        form.label,
        this.data.activeTemplateMeta
      );
    }
    this.applySchemaChange(tab, (list) => {
      const next = list.slice();
      if (form.id) {
        return next.map((item) => {
          if (item.id === form.id && isSectionNode(item)) {
            return {
              ...item,
              id: sectionKey,
              key: sectionKey,
              label: form.label,
              description: form.description,
              nodeType: "section",
              type: "section",
            };
          }
          if (!isSectionNode(item) && form.id && item.sectionId === form.id) {
            return { ...item, sectionId: sectionKey };
          }
          return item;
        });
      }
      next.push({
        id: sectionKey,
        key: sectionKey,
        label: form.label,
        description: form.description,
        nodeType: "section",
        type: "section",
      });
      return next;
    });
    this.closeGroupModal();
    try {
      await this.persistTemplateChanges(null, null, "", "", {
        reload: false,
        skipOverlay: true,
      });
      wx.showToast({ title: "分组已保存", icon: "success" });
    } catch (err) {
      console.warn("save group failed", err);
      wx.showToast({ title: "保存失败", icon: "none" });
    }
  },

  onSectionEditField(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id || !this.data.activeSection) return;
    const list = this.data.schemaDraft[this.data.activeSection] || [];
    const target = list.find((item) => item.id === id);
    if (!target) return;
    this.openFieldModal(this.data.activeSection, target);
  },

  onSectionDeleteField(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id || !this.data.activeSection) return;
    wx.showModal({
      title: "删除字段",
      content: "确认删除该字段吗？",
      success: (res) => {
        if (!res.confirm) return;
        this.applySchemaChange(this.data.activeSection, (list) =>
          list.filter((item) => item.id !== id)
        );
        this.persistTemplateChanges(null, null, "", "", {
          reload: false,
          skipOverlay: true,
        }).catch((err) => {
          console.warn("delete field failed", err);
          wx.showToast({ title: "删除失败", icon: "none" });
        });
      },
    });
  },

  onSectionMoveField(e) {
    const { id, direction } = e.currentTarget.dataset || {};
    if (!id || !direction || !this.data.activeSection) return;
    this.applySchemaChange(this.data.activeSection, (list) => {
      const index = list.findIndex((item) => item.id === id);
      if (index < 0) return list;
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= list.length) return list;
      const next = list.slice();
      const temp = next[targetIndex];
      next[targetIndex] = next[index];
      next[index] = temp;
      return next;
    });
    this.persistTemplateChanges(null, null, "", "", {
      reload: false,
      skipOverlay: true,
    }).catch((err) => {
      console.warn("reorder field failed", err);
      wx.showToast({ title: "更新顺序失败", icon: "none" });
    });
  },

  openFieldModal(tab, field) {
    const valueLabel = getValueTypeLabel(field.valueType || field.type);
    const inputLabel = getInputTypeLabel(field.type);
    const valueTypeIndex = Math.max(
      0,
      this.data.valueTypeOptions.findIndex(
        (item) => item.value === (field.valueType || field.type || "text")
      )
    );
    const inputTypeIndex = Math.max(
      0,
      this.data.inputTypeOptions.findIndex(
        (item) => item.value === (field.type || "text")
      )
    );
    const groupOptions = this.getGroupOptionsForTab(tab);
    const defaultGroupId = field.sectionId || "";
    let groupIndex = groupOptions.findIndex((opt) => opt.id === defaultGroupId);
    if (groupIndex < 0) groupIndex = 0;
    this.setData({
      fieldModalVisible: true,
      fieldModalTab: tab,
      fieldModalForm: {
        id: field.id || "",
        key: field.key || "",
        label: field.label || "",
        placeholder: field.placeholder || "",
        required: !!field.required,
        type: field.type || "text",
        valueType: field.valueType || field.type || "text",
        defaultValue: field.defaultValue || "",
        options: Array.isArray(field.options) ? field.options : [],
        sectionId: defaultGroupId,
      },
      fieldModalValueTypeLabel: valueLabel,
      fieldModalInputTypeLabel: inputLabel,
      valueTypeIndex,
      inputTypeIndex,
      fieldGroupOptions: groupOptions,
      fieldGroupIndex: groupIndex,
    });
  },

  closeFieldModal() {
    this.setData({ fieldModalVisible: false });
  },

  onFieldModalInput(e) {
    const { name } = e.currentTarget.dataset || {};
    if (!name) return;
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    this.setData({
      fieldModalForm: { ...this.data.fieldModalForm, [name]: value },
    });
  },

  onFieldModalSwitch(e) {
    const { name } = e.currentTarget.dataset || {};
    if (!name) return;
    const value =
      e.detail &&
      typeof e.detail === "object" &&
      e.detail.hasOwnProperty("value")
        ? !!e.detail.value
        : !!e.detail;
    this.setData({
      fieldModalForm: { ...this.data.fieldModalForm, [name]: value },
    });
  },

  onValueTypePick(e) {
    const index = Number(e.detail.value);
    const option = this.data.valueTypeOptions[index];
    if (!option) return;
    this.setData({
      fieldModalForm: { ...this.data.fieldModalForm, valueType: option.value },
      fieldModalValueTypeLabel: option.label,
      valueTypeIndex: index,
    });
  },

  onInputTypePick(e) {
    const index = Number(e.detail.value);
    const option = this.data.inputTypeOptions[index];
    if (!option) return;
    this.setData({
      fieldModalForm: { ...this.data.fieldModalForm, type: option.value },
      fieldModalInputTypeLabel: option.label,
      inputTypeIndex: index,
    });
  },

  onFieldGroupPick(e) {
    const index = Number(e.detail.value);
    const option = this.data.fieldGroupOptions[index];
    if (!option) return;
    this.setData({
      fieldGroupIndex: index,
      fieldModalForm: { ...this.data.fieldModalForm, sectionId: option.id },
    });
  },

  async onFieldModalSave() {
    const tab = this.data.fieldModalTab || this.data.activeSection || "entry";
    const field = this.data.fieldModalForm;
    if (!field.label || !field.label.trim()) {
      wx.showToast({ title: "请输入字段名称", icon: "none" });
      return;
    }
    const resolvedKey =
      (field.key && field.key.trim()) || deriveFieldKeyFromLabel(field.label);
    this.applySchemaChange(tab, (list) => {
      const normalized = {
        id:
          field.id ||
          `${resolvedKey}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        key: resolvedKey,
        label: field.label.trim(),
        placeholder: field.placeholder ? field.placeholder.trim() : "",
        required: !!field.required,
        type: field.type || "text",
        valueType: field.valueType || field.type || "text",
        defaultValue: field.defaultValue || "",
        options: Array.isArray(field.options) ? field.options : [],
        sectionId: field.sectionId || "",
      };
      const index = list.findIndex((item) => item.id === normalized.id);
      if (index >= 0) {
        list[index] = normalized;
      } else {
        list.push(normalized);
      }
      return list;
    });
    this.closeFieldModal();
    try {
      await this.persistTemplateChanges(null, null, "", "", {
        reload: false,
        skipOverlay: true,
      });
      wx.showToast({ title: "字段已更新", icon: "success" });
    } catch (err) {
      console.warn("save field failed", err);
      wx.showToast({ title: "保存失败", icon: "none" });
    }
  },

  buildSectionLabelMap(list = []) {
    const map = {};
    (list || []).forEach((item) => {
      if (isSectionNode(item)) {
        const key = typeof item.key === "string" ? item.key : "";
        if (key) {
          map[key] = item.label || key;
        }
      }
    });
    return map;
  },

  updateSectionFieldView(list = [], sourceList = null) {
    const decorated = decorateFieldList(list).map((item, index) => ({
      ...item,
      y: index * this.data.fieldItemHeight,
    }));
    this.setData({
      sectionFieldsRaw: decorated,
      sectionFields: decorated,
      activeSectionMap: this.buildSectionLabelMap(sourceList || list),
    });
  },

  reorderFieldsWithinGroup(list = [], groupKey = "", orderedIds = []) {
    const targetGroupId = groupKey ? groupKey.trim() : "";
    const orderedIdSet = new Set(orderedIds || []);
    const idToField = new Map();
    (list || []).forEach((item) => {
      if (!item || isSectionNode(item)) return;
      idToField.set(item.id, item);
    });
    const belongsToGroup = (item) => {
      if (!item || isSectionNode(item)) return false;
      const sid = (item.sectionId || "").trim();
      return targetGroupId ? sid === targetGroupId : !sid;
    };
    const orderedFields = [];
    orderedIds.forEach((id) => {
      const node = idToField.get(id);
      if (node && belongsToGroup(node)) orderedFields.push(node);
    });
    const leftover = (list || []).filter(
      (item) =>
        !isSectionNode(item) &&
        belongsToGroup(item) &&
        !orderedIdSet.has(item.id)
    );
    const queue = orderedFields.concat(leftover);
    const next = [];
    (list || []).forEach((item) => {
      if (!item) return;
      if (isSectionNode(item) || !belongsToGroup(item)) {
        next.push(item);
        return;
      }
      next.push(queue.length ? queue.shift() : item);
    });
    return next;
  },

  onFieldDragStart(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id) return;
    this.setData({ fieldDragId: id });
  },

  onFieldPositionChange(e) {
    if (!e.detail || e.detail.source !== "touch") return;
    const { id } = e.currentTarget.dataset || {};
    if (!id) return;
    const { sectionFields, fieldItemHeight } = this.data;
    if (!sectionFields || !sectionFields.length) return;
    const currentIndex = sectionFields.findIndex((item) => item.id === id);
    if (currentIndex < 0) return;
    const targetY =
      typeof e.detail.y === "number"
        ? e.detail.y
        : sectionFields[currentIndex].y;
    const targetIndex = Math.max(
      0,
      Math.min(Math.round(targetY / fieldItemHeight), sectionFields.length - 1)
    );
    if (targetIndex === currentIndex) return;
    const reordered = [...sectionFields];
    const [moved] = reordered.splice(currentIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    const laidOut = reordered.map((item, idx) => ({
      ...item,
      y: idx * fieldItemHeight,
    }));
    this.setData({ sectionFields: laidOut });
  },

  async onFieldDragEnd() {
    const section = this.data.activeSection;
    if (!section || !["entry", "exit", "daily"].includes(section)) {
      this.setData({ fieldDragId: "" });
      return;
    }
    const groupKey = this.data.activeGroupId || "";
    const ordered = (this.data.sectionFields || [])
      .slice()
      .sort((a, b) => a.y - b.y);
    const orderedIds = ordered.map((item) => item.id);
    this.applySchemaChange(section, (list) =>
      this.reorderFieldsWithinGroup(list, groupKey, orderedIds)
    );
    const laidOut = ordered.map((item, idx) => ({
      ...item,
      y: idx * this.data.fieldItemHeight,
    }));
    this.setData({ sectionFields: laidOut, fieldDragId: "" });
    try {
      await this.persistTemplateChanges(null, null, "", "", {
        reload: false,
        skipOverlay: true,
      });
    } catch (err) {
      console.warn("reorder field failed", err);
      wx.showToast({ title: "更新顺序失败", icon: "none" });
    }
  },

  getSectionsForTab(tab) {
    const list = Array.isArray(this.data.schemaDraft[tab])
      ? this.data.schemaDraft[tab]
      : [];
    return list.filter((item) => isSectionNode(item));
  },

  getGroupOptionsForTab(tab) {
    const sections = this.getSectionsForTab(tab);
    const options = [{ id: "", label: "不分组" }];
    sections.forEach((section) => {
      const key = section.key || section.id;
      if (key) {
        options.push({
          id: key,
          label: section.label || key,
        });
      }
    });
    return options;
  },

  applySchemaChange(tab, updater) {
    const current = Array.isArray(this.data.schemaDraft[tab])
      ? this.data.schemaDraft[tab]
      : [];
    const nextList = updater(current.slice()) || [];
    const nextDraft = { ...this.data.schemaDraft, [tab]: nextList };
    const schemaCounts = {
      ...this.data.schemaCounts,
      [tab]: countRenderableFields(nextList),
    };
    const update = {
      schemaDraft: nextDraft,
      schemaCounts,
    };
    if (this.data.activeTemplateMeta) {
      update.activeTemplateMeta = {
        ...this.data.activeTemplateMeta,
        counts: { ...schemaCounts },
      };
    }
    this.setData(update, () => {
      if (this.data.activeSection === tab) {
        this.refreshSectionOverview(tab, {
          maintainDrawer: true,
          list: nextList,
        });
      }
    });
  },

  buildSchemaDraft(doc) {
    if (!doc) return createEmptySchema();
    const entry = normalizeSectionAssignments(
      withFieldIds(doc.entrySchema || [])
    );
    const exit = normalizeSectionAssignments(
      withFieldIds(doc.exitSchema || [])
    );
    const daily = normalizeSectionAssignments(
      withFieldIds(doc.dailySchema || [])
    );
    return {
      currentTab: doc.currentTab || "entry",
      entry,
      exit,
      daily,
    };
  },

  stripRuntimeFields(list = []) {
    return (list || []).map((item) => {
      const {
        optionsText,
        computeEnabled,
        computeExpression,
        computeDescription,
        computeSample,
        computeVariablesText,
        ...rest
      } = item;
      return rest;
    });
  },

  noop() {},
});
