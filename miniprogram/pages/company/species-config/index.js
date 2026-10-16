const resources = require("../../../services/resources");
const speciesConfig = require("../../../services/speciesConfig");
const { generateSectionId } = require("../../../utils/section");
const layout = require("../../../utils/layout");

const EXTRA_TYPES = [
  { text: "单行文本", value: "text" },
  { text: "多行文本", value: "textarea" },
  { text: "数字输入", value: "number" },
  { text: "整数输入", value: "digit" },
  { text: "日期选择", value: "date" },
  { text: "时间选择", value: "time" },
  { text: "下拉选择", value: "picker" },
  { text: "开关", value: "switch" },
];

const VALUE_TYPE_OPTIONS = [
  { text: "文本", value: "text" },
  { text: "多行文本", value: "textarea" },
  { text: "数字", value: "number" },
  { text: "整数", value: "integer" },
  { text: "小数", value: "decimal" },
  { text: "日期", value: "date" },
  { text: "时间", value: "time" },
  { text: "选项", value: "picker" },
  { text: "是/否", value: "boolean" },
];

const EXTRA_TYPE_MAP = EXTRA_TYPES.reduce((map, item) => {
  map[item.value] = item.text;
  return map;
}, {});

const VALUE_TYPE_LABEL_MAP = VALUE_TYPE_OPTIONS.reduce((map, item) => {
  map[item.value] = item.text;
  return map;
}, {});

const FIELD_ITEM_HEIGHT_RPX = 200;
let FIELD_ITEM_HEIGHT_PX = 110;
try {
  const info = wx.getSystemInfoSync();
  if (info && info.windowWidth) {
    FIELD_ITEM_HEIGHT_PX = Math.max(
      90,
      Math.round((FIELD_ITEM_HEIGHT_RPX / 750) * info.windowWidth)
    );
  }
} catch (err) {
  FIELD_ITEM_HEIGHT_PX = 102;
}
const SECTION_META = {
  entry: { id: "entry", name: "进栏记录表", desc: "入栏阶段信息" },
  exit: { id: "exit", name: "出栏记录表", desc: "出栏/采收阶段信息" },
  daily: { id: "daily", name: "每日记录表", desc: "日常巡检/日报" },
};

let extraUid = 0;

function nextExtraKey(prefix = "extra") {
  extraUid += 1;
  const timestamp = Date.now().toString(36);
  return `${prefix}-${timestamp}-${extraUid}`;
}

function generateSectionKey(speciesName = "", label = "") {
  return generateSectionId(speciesName, label || "分组");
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

function deduceBaseType(key) {
  const numericKeys = [
    "entryQuantity",
    "entryFeedWeight",
    "initialChickenAge",
    "exitQuantity",
    "exitWeight",
    "feedSupplementWeight",
    "totalFeed",
    "currentQuantity",
    "remainingFeed",
    "deaths",
  ];
  const dateKeys = ["entryTime", "exitTime", "harvestTime"];
  if (numericKeys.includes(key)) return "digit";
  if (dateKeys.includes(key)) return "date";
  return "text";
}

function normalizeSectionAssignmentsForState(state = {}) {
  const sections = Array.isArray(state.sections) ? state.sections.slice() : [];
  const extras = Array.isArray(state.extras) ? state.extras.slice() : [];
  const baseSectionMap = state.baseSectionMap
    ? { ...state.baseSectionMap }
    : {};
  const sectionKeyMap = new Map();
  sections.forEach((section) => {
    if (!section) return;
    const key = (section.key || section.id || "").trim();
    const id = (section.id || "").trim();
    if (key) {
      sectionKeyMap.set(key, key);
      if (id) sectionKeyMap.set(id, key);
    } else if (id) {
      sectionKeyMap.set(id, id);
    }
  });
  const normalizeId = (value) => {
    const raw = (value || "").trim();
    if (!raw) return "";
    return sectionKeyMap.get(raw) || raw;
  };
  const normalizedExtras = extras.map((item) => ({
    ...item,
    sectionId: normalizeId(item.sectionId),
  }));
  const normalizedBaseMap = {};
  Object.keys(baseSectionMap).forEach((key) => {
    normalizedBaseMap[key] = normalizeId(baseSectionMap[key]);
  });
  return {
    ...state,
    sections,
    extras: normalizedExtras,
    baseSectionMap: normalizedBaseMap,
  };
}

function formatDateLabel(ts) {
  if (!Number.isFinite(ts)) return "";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value) => `${value}`.padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}`;
}

function countFieldsInLayout(layout = []) {
  return (layout || []).filter((node) => node && node.nodeType !== "section")
    .length;
}

function normalizeSchemaArray(schema) {
  if (!Array.isArray(schema)) return [];
  return schema
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const nodeType =
        item.nodeType === "section" ||
        (item.type && item.type.toLowerCase() === "section")
          ? "section"
          : "field";
      const key = typeof item.key === "string" ? item.key : "";
      if (!key) return null;
      const compute =
        item.compute && typeof item.compute === "object"
          ? item.compute
          : undefined;
      const unit = item.unit !== undefined ? item.unit : undefined;
      const min = Number.isFinite(item.min) ? item.min : undefined;
      const max = Number.isFinite(item.max) ? item.max : undefined;
      const minLength = Number.isFinite(item.minLength) ? item.minLength : undefined;
      const maxLength = Number.isFinite(item.maxLength) ? item.maxLength : undefined;
      const step = Number.isFinite(item.step) ? item.step : undefined;
      const pattern = typeof item.pattern === "string" ? item.pattern : undefined;
      const rules = Array.isArray(item.rules) ? item.rules.slice() : undefined;
      if (nodeType === "section") {
        return {
          nodeType: "section",
          id: item.id || key,
          key,
          label: item.label || key,
          description: item.description || "",
        };
      }
      const sectionId =
        typeof item.sectionId === "string"
          ? item.sectionId.trim()
          : typeof item.groupId === "string"
          ? item.groupId.trim()
          : undefined;
      const normalized = {
        nodeType: "field",
        key,
        label: item.label,
        placeholder: item.placeholder,
        required: !!item.required,
        type: item.type || deduceBaseType(item.key),
        valueType: item.valueType || item.type || deduceBaseType(item.key),
        defaultValue: item.defaultValue !== undefined ? item.defaultValue : "",
        rows: item.rows,
        options: Array.isArray(item.options) ? item.options : [],
      };
      if (compute !== undefined) normalized.compute = compute;
      if (unit !== undefined) normalized.unit = unit;
      if (min !== undefined) normalized.min = min;
      if (max !== undefined) normalized.max = max;
      if (minLength !== undefined) normalized.minLength = minLength;
      if (maxLength !== undefined) normalized.maxLength = maxLength;
      if (step !== undefined) normalized.step = step;
      if (pattern !== undefined) normalized.pattern = pattern;
      if (rules !== undefined) normalized.rules = rules;
      if (sectionId !== undefined) {
        normalized.sectionId = sectionId;
      }
      return normalized;
    })
    .filter(Boolean);
}

function decomposeSchema(schema, type) {
  const baseDefs = speciesConfig.getBaseFieldDefinitions(type);
  const overrides = {};
  const extras = [];
  const sections = [];
  const baseSectionMap = {};
  const baseOrder = [];
  const normalized = normalizeSchemaArray(schema);
  normalized.forEach((field) => {
    if (field.nodeType === "section") {
      const sectionKey = field.key || nextExtraKey(`${type}-section`);
      sections.push({
        id: field.id || sectionKey,
        key: sectionKey,
        label: field.label || sectionKey,
        description: field.description || "",
      });
      return;
    }
    const key = field.key;
    if (!key) return;
    const hasExplicitSection = Object.prototype.hasOwnProperty.call(
      field,
      "sectionId"
    );
    const sectionId = hasExplicitSection ? field.sectionId : "";
    if (baseDefs[key]) {
      overrides[key] = {
        label: field.label || baseDefs[key].label || key,
        placeholder: field.placeholder || baseDefs[key].placeholder || "",
        required:
          field.required !== undefined
            ? field.required
            : baseDefs[key].required || false,
        type: field.type || deduceBaseType(key),
        valueType: field.valueType || field.type || deduceBaseType(key),
        defaultValue:
          field.defaultValue !== undefined
            ? field.defaultValue
            : baseDefs[key].defaultValue,
        compute: field.compute,
        unit: field.unit,
        min: field.min,
        max: field.max,
        minLength: field.minLength,
        maxLength: field.maxLength,
        step: field.step,
        pattern: field.pattern,
        rules: field.rules,
        options: Array.isArray(field.options) ? field.options : [],
      };
      if (sectionId) {
        baseSectionMap[key] = sectionId;
      }
      if (!baseOrder.includes(key)) baseOrder.push(key);
    } else {
      const extraKey = key || nextExtraKey(type);
      extras.push({
        key,
        label: field.label || key,
        placeholder: field.placeholder || "",
        required: !!field.required,
        type: field.type || "text",
        valueType: field.valueType || field.type || "text",
        defaultValue:
          field.defaultValue !== undefined ? field.defaultValue : "",
        rows: field.rows || 3,
        options: Array.isArray(field.options) ? field.options : [],
        __key: extraKey,
        sectionId: sectionId || "",
        compute: field.compute,
        unit: field.unit,
        min: field.min,
        max: field.max,
        minLength: field.minLength,
        maxLength: field.maxLength,
        step: field.step,
        pattern: field.pattern,
        rules: field.rules,
      });
    }
  });
  const fallbackOrder = Object.keys(baseDefs);
  let order = baseOrder.slice();
  let disabledBases = [];
  if (!order.length) {
    order = [];
    disabledBases = fallbackOrder.slice();
  } else {
    disabledBases = fallbackOrder.filter((key) => !order.includes(key));
  }
  order.forEach((key) => {
    if (!overrides[key]) {
      overrides[key] = {
        label: baseDefs[key].label || key,
        placeholder: baseDefs[key].placeholder || "",
        required: !!baseDefs[key].required,
        type: baseDefs[key].type || deduceBaseType(key),
        valueType:
          baseDefs[key].valueType || baseDefs[key].type || deduceBaseType(key),
        defaultValue: baseDefs[key].defaultValue,
        compute: baseDefs[key].compute,
        unit: baseDefs[key].unit,
        min: baseDefs[key].min,
        max: baseDefs[key].max,
        minLength: baseDefs[key].minLength,
        maxLength: baseDefs[key].maxLength,
        step: baseDefs[key].step,
        pattern: baseDefs[key].pattern,
        rules: baseDefs[key].rules,
        options: Array.isArray(baseDefs[key].options) ? baseDefs[key].options : [],
      };
    }
    if (!baseSectionMap[key]) {
      baseSectionMap[key] = "";
    }
  });
  return { overrides, extras, order, sections, baseSectionMap, disabledBases };
}

function buildSchemaFromState(type, state) {
  const baseDefs = speciesConfig.getBaseFieldDefinitions(type);
  const disabledBaseSet = new Set(
    (Array.isArray(state.disabledBases) ? state.disabledBases : []).filter(
      Boolean
    )
  );
  const shouldFallback =
    (!Array.isArray(state.order) || !state.order.length) &&
    disabledBaseSet.size === 0;
  const orderSource = shouldFallback
    ? Object.keys(baseDefs)
    : Array.isArray(state.order)
    ? state.order
    : [];
  const order = orderSource.filter((key) => !disabledBaseSet.has(key));
  const schema = [];
  const sections = Array.isArray(state.sections) ? state.sections : [];
  const extras = Array.isArray(state.extras) ? state.extras : [];
  const baseSectionMap = state.baseSectionMap || {};
  const overrides = state.overrides || {};
  const usedBase = new Set();
  const usedExtras = new Set();

  const pushBaseField = (key) => {
    if (disabledBaseSet.has(key)) return;
    if (!baseDefs[key]) return;
    const override = overrides[key] || {};
    const type = override.type || deduceBaseType(key);
    const valueType = override.valueType || type || deduceBaseType(key);
    const defaultValue =
      override.defaultValue !== undefined
        ? override.defaultValue
        : baseDefs[key].defaultValue;
    const compute =
      override.compute !== undefined ? override.compute : baseDefs[key].compute;
    const unit =
      override.unit !== undefined ? override.unit : baseDefs[key].unit;
    const min =
      override.min !== undefined ? override.min : baseDefs[key].min;
    const max =
      override.max !== undefined ? override.max : baseDefs[key].max;
    const minLength =
      override.minLength !== undefined
        ? override.minLength
        : baseDefs[key].minLength;
    const maxLength =
      override.maxLength !== undefined
        ? override.maxLength
        : baseDefs[key].maxLength;
    const step =
      override.step !== undefined ? override.step : baseDefs[key].step;
    const pattern =
      override.pattern !== undefined
        ? override.pattern
        : baseDefs[key].pattern;
    const rules =
      override.rules !== undefined ? override.rules : baseDefs[key].rules;
    const options =
      override.options !== undefined
        ? override.options
        : baseDefs[key].options;
    schema.push({
      key,
      label: override.label || baseDefs[key].label || key,
      placeholder: override.placeholder || baseDefs[key].placeholder || "",
      required:
        override.required !== undefined
          ? !!override.required
          : !!baseDefs[key].required,
      type,
      valueType,
      defaultValue,
      sectionId: baseSectionMap[key] || "",
      compute,
      unit,
      min,
      max,
      minLength,
      maxLength,
      step,
      pattern,
      rules,
      options: Array.isArray(options) ? options : [],
    });
  };

  const pushExtraField = (extra, index) => {
    if (!extra || !extra.key) return;
    schema.push({
      key: extra.key,
      label: extra.label || extra.key,
      placeholder: extra.placeholder || "",
      required: !!extra.required,
      type: extra.type || "text",
      valueType: extra.valueType || extra.type || "text",
      defaultValue: extra.defaultValue !== undefined ? extra.defaultValue : "",
      rows: Number.isFinite(extra.rows) ? extra.rows : undefined,
      options: Array.isArray(extra.options) ? extra.options : [],
      sectionId: extra.sectionId || "",
      compute: extra.compute,
      unit: extra.unit,
      min: extra.min,
      max: extra.max,
      minLength: extra.minLength,
      maxLength: extra.maxLength,
      step: extra.step,
      pattern: extra.pattern,
      rules: extra.rules,
    });
    usedExtras.add(index);
  };

  sections.forEach((section) => {
    const sectionKey = section.key || section.id;
    if (!sectionKey) return;
    schema.push({
      nodeType: "section",
      type: "section",
      key: sectionKey,
      label: section.label || sectionKey,
      description: section.description || "",
    });
    order.forEach((key) => {
      if (usedBase.has(key)) return;
      if ((baseSectionMap[key] || "") === sectionKey) {
        if (disabledBaseSet.has(key)) return;
        pushBaseField(key);
        usedBase.add(key);
      }
    });
    extras.forEach((extra, index) => {
      if (usedExtras.has(index)) return;
      if ((extra.sectionId || "") === sectionKey) {
        pushExtraField(extra, index);
      }
    });
  });

  order.forEach((key) => {
    if (!usedBase.has(key)) {
      pushBaseField(key);
      usedBase.add(key);
    }
  });
  extras.forEach((extra, index) => {
    if (!usedExtras.has(index)) {
      pushExtraField(extra, index);
    }
  });
  return schema;
}

function buildPreviewSchemaFromState(type, state) {
  const schema = buildSchemaFromState(type, state);
  const hasUngrouped = schema.some(
    (item) =>
      item &&
      item.nodeType !== "section" &&
      (!(item.sectionId && `${item.sectionId}`.trim()))
  );
  if (!hasUngrouped) return schema;
  const marker = {
    nodeType: "section",
    type: "section",
    id: "__preview-ungrouped",
    key: "__preview-ungrouped",
    label: "未分组字段",
    description: "暂未归入记录表",
  };
  const result = [];
  let inserted = false;
  schema.forEach((item) => {
    const isField = item && item.nodeType !== "section";
    const isUngrouped =
      isField && (!(item.sectionId && `${item.sectionId}`.trim()));
    if (isUngrouped && !inserted) {
      result.push(marker);
      inserted = true;
    }
    result.push(item);
  });
  return result;
}

function formatTemplateCounts(counts = {}) {
  const entry = counts.entry || 0;
  const exit = counts.exit || 0;
  const daily = counts.daily || 0;
  return `进栏${entry} · 出栏${exit} · 每日${daily}`;
}

Page({
  data: {
    loading: true,
    saving: false,
    tenantId: "",
    tenantName: "",
    speciesId: "",
    activeSection: "entry",
    schemaCounts: { entry: 0, exit: 0, daily: 0 },
    totalFieldCount: 0,
    activeSectionTitle: SECTION_META.entry.name,
    activeSectionSubtitle: SECTION_META.entry.desc,
    activeSectionCount: 0,
    previewSchema: { entry: [], exit: [], daily: [] },
    formContext: {
      id: "",
      name: "",
      code: "",
      categoryId: "",
      categoryName: "",
      updatedAtLabel: "",
    },
    sectionMeta: SECTION_META,
    formState: {
      entry: {
        overrides: {},
        extras: [],
        order: [],
        sections: [],
        baseSectionMap: {},
        disabledBases: [],
      },
      exit: {
        overrides: {},
        extras: [],
        order: [],
        sections: [],
        baseSectionMap: {},
        disabledBases: [],
      },
      daily: {
        overrides: {},
        extras: [],
        order: [],
        sections: [],
        baseSectionMap: {},
        disabledBases: [],
      },
    },
    formLayouts: { entry: [], exit: [], daily: [] },
    formGroupCards: { entry: [], exit: [], daily: [] },
    groupCards: [],
    groupDrawerVisible: false,
    groupDrawerTitle: "",
    groupDrawerCount: 0,
    groupDrawerFields: [],
    activeDrawerGroupKey: "",
    fieldDragId: "",
    fieldItemHeight: FIELD_ITEM_HEIGHT_PX,
    fieldItemHeightRpx: FIELD_ITEM_HEIGHT_RPX,
    groupModalVisible: false,
    groupModalSection: "entry",
    groupModalForm: { id: "", label: "", description: "" },
    fieldModalVisible: false,
    fieldModalMode: "create",
    fieldModalSection: "entry",
    fieldModalIndex: -1,
    fieldModalKey: "",
    fieldModalKeyReadonly: false,
    fieldModalForm: {
      key: "",
      label: "",
      placeholder: "",
      required: false,
      type: "text",
      valueType: "text",
      defaultValue: "",
      sectionId: "",
    },
    fieldTypeOptions: EXTRA_TYPES,
    fieldTypeIndex: 0,
    fieldTypeLabel: EXTRA_TYPES[0].text,
    fieldValueTypeOptions: VALUE_TYPE_OPTIONS,
    fieldValueTypeIndex: 0,
    fieldValueTypeLabel: VALUE_TYPE_OPTIONS[0].text,
    fieldGroupOptions: [],
    fieldGroupIndex: 0,
    fieldGroupLabel: "不分组",
    extraTypeMap: EXTRA_TYPE_MAP,
    valueTypeLabelMap: VALUE_TYPE_LABEL_MAP,
    templatePickerVisible: false,
    templatePickerOptions: [],
    templatePickerSelected: "",
    categories: [],
    categoryTemplates: {},
    speciesTemplateMeta: [],
    popupHeights: layout.getPopupHeights(),
  },

  onLoad(options = {}) {
    this.routeOptions = options;
    this._pendingSchemaSaveOptions = null;
    this._templateMetaPromise = null;
    const tenantName = options.tenantName
      ? decodeURIComponent(options.tenantName)
      : "";
    this.setData({ tenantName });
    const eventChannel =
      this.getOpenerEventChannel && this.getOpenerEventChannel();
    let bound = false;
    if (eventChannel && eventChannel.on) {
      bound = true;
      eventChannel.on("speciesConfigInit", (data) => {
        this.bootstrapFromInitData(data || {});
      });
    }
    if (!bound) {
      wx.showToast({ title: "请从物种列表进入", icon: "none" });
      setTimeout(() => wx.navigateBack({ delta: 1 }), 800);
    }
  },

  bootstrapFromInitData(payload) {
    const species = payload.species;
    if (!species) {
      wx.showToast({ title: "物种信息缺失", icon: "none" });
      setTimeout(() => wx.navigateBack({ delta: 1 }), 800);
      return;
    }
    this.categoryTemplateMap = payload.categoryTemplates || {};
    this.speciesTemplateMeta = payload.speciesTemplateMeta || [];
    this.setData({
      tenantId: payload.tenantId || this.routeOptions.tenantId || "",
      tenantName: payload.tenantName || this.data.tenantName,
      categories: payload.categories || [],
      categoryTemplates: this.categoryTemplateMap,
      speciesTemplateMeta: this.speciesTemplateMeta,
    });
    this.refreshTemplateMeta({ force: true, silent: true }).catch(() => {});
    this.prepareFormState(species);
  },

  getCategoryNameById(id) {
    const category = (this.data.categories || []).find(
      (item) => item.id === id
    );
    return category ? category.name || "未分类" : "未分类";
  },

  prepareFormState(species) {
    const normalizeState = (state) => ({
      overrides: state && state.overrides ? { ...state.overrides } : {},
      extras: Array.isArray(state && state.extras) ? state.extras.slice() : [],
      order: Array.isArray(state && state.order) ? state.order.slice() : [],
      sections: Array.isArray(state && state.sections)
        ? state.sections.slice()
        : [],
      baseSectionMap:
        state && state.baseSectionMap ? { ...state.baseSectionMap } : {},
      disabledBases: Array.isArray(state && state.disabledBases)
        ? state.disabledBases.slice()
        : [],
    });
    const entryState = normalizeSectionAssignmentsForState(
      normalizeState(decomposeSchema(species.entrySchema, "entry"))
    );
    const exitState = normalizeSectionAssignmentsForState(
      normalizeState(decomposeSchema(species.exitSchema, "exit"))
    );
    const dailyState = normalizeSectionAssignmentsForState(
      normalizeState(decomposeSchema(species.dailySchema, "daily"))
    );
    const speciesId = species._id || species.id || "";
    this.routeOptions = this.routeOptions || {};
    this.routeOptions.category =
      species.category || this.routeOptions.category || "";
    this.setData(
      {
        speciesId,
        formState: {
          entry: entryState,
          exit: exitState,
          daily: dailyState,
        },
        formContext: {
          id: speciesId,
          name: species.name || "未命名物种",
          code: species.code || "",
          categoryId: species.category || "",
          categoryName: this.getCategoryNameById(species.category || ""),
          updatedAtLabel: formatDateLabel(
            species.updatedAt || species.createdAt
          ),
        },
      },
      () => {
        this.refreshFormLayouts();
        this.syncActiveSectionState();
        this.updateSchemaCounts();
        this.updatePreviewSchema();
        this.setData({ loading: false });
      }
    );
  },

  updateSchemaCounts() {
    const counts = {};
    let totalFieldCount = 0;
    ["entry", "exit", "daily"].forEach((type) => {
      const state = this.data.formState[type] || {};
      const sectionCount = Array.isArray(state.sections)
        ? state.sections.length
        : 0;
      counts[type] = sectionCount;
      const layout = this.data.formLayouts[type] || [];
      totalFieldCount += countFieldsInLayout(layout);
    });
    this.setData({ schemaCounts: counts, totalFieldCount }, () => {
      this.updateActiveSectionMeta();
    });
  },

  updatePreviewSchema() {
    const preview = {
      entry: buildPreviewSchemaFromState("entry", this.data.formState.entry),
      exit: buildPreviewSchemaFromState("exit", this.data.formState.exit),
      daily: buildPreviewSchemaFromState("daily", this.data.formState.daily),
    };
    this.setData({ previewSchema: preview });
  },

  refreshTemplateMeta(options = {}) {
    const { force = false, silent = false } = options || {};
    if (this._templateMetaPromise) return this._templateMetaPromise;
    const task = resources
      .getSpeciesMeta(force)
      .then((meta) => {
        if (!meta) return null;
        const categories = Array.isArray(meta.categories)
          ? meta.categories
          : [];
        const categoryTemplateMap = {};
        (meta.categoryTemplates || []).forEach((item) => {
          if (!item || !item.categoryId) return;
          categoryTemplateMap[item.categoryId] = item;
        });
        const speciesTemplates = Array.isArray(meta.speciesTemplates)
          ? meta.speciesTemplates
          : [];
        this.categoryTemplateMap = categoryTemplateMap;
        this.speciesTemplateMeta = speciesTemplates;
        this.setData({
          categories,
          categoryTemplates: categoryTemplateMap,
          speciesTemplateMeta: speciesTemplates,
        });
        return meta;
      })
      .catch((err) => {
        console.warn("refresh template meta failed", err);
        if (!silent) {
          wx.showToast({ title: "模板数据刷新失败", icon: "none" });
        }
        return null;
      })
      .finally(() => {
        this._templateMetaPromise = null;
      });
    this._templateMetaPromise = task;
    return task;
  },

  syncActiveSectionState() {
    const cards = this.data.formGroupCards[this.data.activeSection] || [];
    this.setData({
      groupCards: cards,
    });
  },

  updateActiveSectionMeta(section = this.data.activeSection) {
    if (section === "preview") {
      this.setData({
        activeSectionTitle: "字段预览",
        activeSectionSubtitle: "查看整体表单呈现",
        activeSectionCount: this.data.totalFieldCount || 0,
      });
      return;
    }
    const targetSection = ["entry", "exit", "daily"].includes(section)
      ? section
      : "entry";
    const meta = SECTION_META[targetSection] || {};
    const layout = this.data.formLayouts[targetSection] || [];
    const fieldCount = countFieldsInLayout(layout);
    this.setData({
      activeSectionTitle: meta.name || "",
      activeSectionSubtitle: meta.desc || "",
      activeSectionCount: fieldCount,
    });
  },

  onToggleSection(e) {
    const { tab } = e.currentTarget.dataset || {};
    const allowedTabs = ["entry", "exit", "daily", "preview"];
    if (!tab || !allowedTabs.includes(tab)) return;
    if (tab === this.data.activeSection) return;
    this.setData(
      {
        activeSection: tab,
        groupDrawerVisible: false,
        activeDrawerGroupKey: "",
      },
      () => {
        this.syncActiveSectionState();
        this.updateActiveSectionMeta(tab);
      }
    );
  },

  composeLayout(type) {
    const state = this.data.formState[type] || {};
    const baseDefs = speciesConfig.getBaseFieldDefinitions(type);
    const sections = Array.isArray(state.sections) ? state.sections : [];
    const extras = Array.isArray(state.extras) ? state.extras : [];
    const disabledBaseSet = new Set(
      (Array.isArray(state.disabledBases) ? state.disabledBases : []).filter(
        Boolean
      )
    );
    const groupLabelMap = {};
    sections.forEach((section) => {
      const key = section.key || section.id;
      if (!key) return;
      groupLabelMap[key] = section.label || key;
    });
    const shouldFallback =
      (!Array.isArray(state.order) || !state.order.length) &&
      disabledBaseSet.size === 0;
    const orderSource = shouldFallback
      ? Object.keys(baseDefs)
      : Array.isArray(state.order)
      ? state.order
      : [];
    const order = orderSource.filter((key) => !disabledBaseSet.has(key));
    const overrides = state.overrides || {};
    const baseSectionMap = state.baseSectionMap || {};
    const layout = [];
    const usedBase = new Set();
    const usedExtras = new Set();

    const pushBase = (key) => {
      if (disabledBaseSet.has(key)) return;
      const base = baseDefs[key] || {};
      const override = overrides[key] || {};
      const typeValue = override.type || deduceBaseType(key);
      const valueType = override.valueType || typeValue || deduceBaseType(key);
      const defaultValue =
        override.defaultValue !== undefined ? override.defaultValue : "";
      const sectionId = baseSectionMap[key] || "";
      layout.push({
        nodeType: "field",
        origin: "base",
        id: key,
        key,
        label: override.label || base.label || key,
        placeholder: override.placeholder || base.placeholder || "",
        required:
          override.required !== undefined
            ? !!override.required
            : !!base.required,
        type: typeValue,
        valueType,
        defaultValue,
        sectionId,
        groupLabel: sectionId ? groupLabelMap[sectionId] || "" : "",
      });
    };

    const pushExtra = (extra, index) => {
      const sectionId = extra.sectionId || "";
      layout.push({
        nodeType: "field",
        origin: "extra",
        id: extra.__key || extra.key || `extra-${index}`,
        key: extra.key,
        index,
        label: extra.label || extra.key,
        placeholder: extra.placeholder || "",
        required: !!extra.required,
        type: extra.type || "text",
        valueType: extra.valueType || extra.type || "text",
        defaultValue:
          extra.defaultValue !== undefined ? extra.defaultValue : "",
        sectionId,
        groupLabel: sectionId ? groupLabelMap[sectionId] || "" : "",
      });
      usedExtras.add(index);
    };

    sections.forEach((section) => {
      const sectionKey = section.key || section.id;
      if (!sectionKey) return;
      layout.push({
        nodeType: "section",
        id: section.id || sectionKey,
        key: sectionKey,
        label: section.label || sectionKey,
        description: section.description || "",
      });
      order.forEach((key) => {
        if (usedBase.has(key)) return;
        if ((baseSectionMap[key] || "") === sectionKey) {
          pushBase(key);
          usedBase.add(key);
        }
      });
      extras.forEach((extra, index) => {
        if (usedExtras.has(index)) return;
        if ((extra.sectionId || "") === sectionKey) {
          pushExtra(extra, index);
        }
      });
    });

    order.forEach((key) => {
      if (!usedBase.has(key)) {
        pushBase(key);
        usedBase.add(key);
      }
    });
    extras.forEach((extra, index) => {
      if (!usedExtras.has(index)) {
        pushExtra(extra, index);
      }
    });
    return layout;
  },

  refreshFormLayouts(targetType = null) {
    const types = targetType ? [targetType] : ["entry", "exit", "daily"];
    const nextLayouts = { ...this.data.formLayouts };
    const nextCards = { ...this.data.formGroupCards };
    types.forEach((type) => {
      const layout = this.composeLayout(type);
      nextLayouts[type] = layout;
      const cards = this.buildGroupCards(type, layout);
      nextCards[type] = cards;
    });
    this.setData(
      { formLayouts: nextLayouts, formGroupCards: nextCards },
      () => {
        this.syncActiveSectionState();
        this.updateSchemaCounts();
        this.updatePreviewSchema();
        this.refreshActiveDrawerFields();
      }
    );
  },

  buildGroupCards(type, layout = []) {
    const state = this.data.formState[type] || {};
    const sections = Array.isArray(state.sections) ? state.sections : [];
    const countMap = {};
    (layout || []).forEach((node) => {
      if (!node || node.nodeType === "section") return;
      const key =
        node.sectionId && node.sectionId.trim() ? node.sectionId.trim() : "";
      countMap[key] = (countMap[key] || 0) + 1;
    });
    const cards = sections.map((section) => {
      const key = section.key || section.id || "";
      return {
        id: section.id || section.key || key,
        key,
        label: section.label || key || "未命名记录表",
        descriptionText: section.description || "点击进入字段配置",
        count: countMap[key] || 0,
        isUngrouped: false,
        typeLabel: "记录表",
        active: false,
        activeClass: "",
      };
    });
    cards.push({
      id: "__ungrouped",
      key: "",
      label: "未分组字段",
      descriptionText: "暂未归类的字段",
      count: countMap[""] || 0,
      isUngrouped: true,
      typeLabel: "默认分组",
      active: false,
      activeClass: "",
    });
    const activeKey = this.data.activeDrawerGroupKey || "";
    cards.forEach((card) => {
      const isActive = card.key === activeKey;
      card.active = isActive;
      card.activeClass = isActive ? "group-card--active" : "";
    });
    return cards;
  },

  getGroupOptions(type) {
    const sections =
      (this.data.formState[type] && this.data.formState[type].sections) || [];
    const options = [{ id: "", label: "不分组" }];
    sections.forEach((section) => {
      const key = section.key || section.id;
      if (key) {
        options.push({ id: key, label: section.label || key });
      }
    });
    return options;
  },

  onAddGroupTap(e) {
    const section =
      (e.currentTarget.dataset && e.currentTarget.dataset.section) ||
      this.data.activeSection ||
      "entry";
    this.openGroupModal(section);
  },

  onEditGroupTap(e) {
    const { type, id } = e.currentTarget.dataset || {};
    if (!["entry", "exit", "daily"].includes(type) || !id) return;
    const sections =
      (this.data.formState[type] && this.data.formState[type].sections) || [];
    const target = sections.find((item) => (item.id || item.key) === id);
    if (!target) return;
    this.openGroupModal(type, target);
  },

  onDeleteGroupTap(e) {
    const { type, id } = e.currentTarget.dataset || {};
    if (!["entry", "exit", "daily"].includes(type) || !id) return;
    const state = this.data.formState[type];
    if (!state) return;
    const target = (state.sections || []).find(
      (item) => (item.id || item.key) === id
    );
    if (!target) return;
    wx.showModal({
      title: "删除记录表",
      content: "删除后该记录表下的字段将变为未分组，确认删除吗？",
      success: (res) => {
        if (!res.confirm) return;
        const groupKey = target.key || target.id;
        const aliasKeys = new Set([groupKey]);
        if (target.id) aliasKeys.add(target.id);
        if (target.key) aliasKeys.add(target.key);
        const sections = (state.sections || []).filter(
          (item) => (item.id || item.key) !== id
        );
        const extras = (state.extras || []).map((extra) =>
          aliasKeys.has(extra.sectionId) ? { ...extra, sectionId: "" } : extra
        );
        const baseSectionMap = { ...(state.baseSectionMap || {}) };
        Object.keys(baseSectionMap).forEach((baseKey) => {
          if (aliasKeys.has(baseSectionMap[baseKey]))
            baseSectionMap[baseKey] = "";
        });
        this.setData(
          {
            [`formState.${type}.sections`]: sections,
            [`formState.${type}.extras`]: extras,
            [`formState.${type}.baseSectionMap`]: baseSectionMap,
          },
          () => {
            this.refreshFormLayouts(type);
            this.persistSchemaChanges({ successMessage: "记录表已删除" });
          }
        );
      },
    });
  },

  openGroupModal(section, group) {
    if (!["entry", "exit", "daily"].includes(section)) return;
    const form = group
      ? {
          id: group.id || group.key || "",
          label: group.label || "",
          description: group.description || "",
        }
      : { id: "", label: "", description: "" };
    this.setData({
      groupModalVisible: true,
      groupModalSection: section,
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

  onGroupModalSave() {
    const section = this.data.groupModalSection;
    if (!["entry", "exit", "daily"].includes(section)) {
      this.closeGroupModal();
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
      sectionKey = generateSectionKey(this.data.formContext.name, form.label);
    }
    const state = this.data.formState[section] || {};
    const sections = Array.isArray(state.sections)
      ? state.sections.slice()
      : [];
    const extras = Array.isArray(state.extras) ? state.extras.slice() : [];
    const baseSectionMap = state.baseSectionMap
      ? { ...state.baseSectionMap }
      : {};
    const oldKey = form.id && form.id.trim() ? form.id.trim() : "";
    if (form.id) {
      const index = sections.findIndex(
        (item) => (item.id || item.key) === form.id
      );
      if (index >= 0) {
        sections[index] = {
          ...sections[index],
          id: sectionKey,
          key: sectionKey,
          label: form.label,
          description: form.description,
        };
      }
      if (oldKey && oldKey !== sectionKey) {
        for (let i = 0; i < extras.length; i += 1) {
          if ((extras[i].sectionId || "") === oldKey) {
            extras[i] = { ...extras[i], sectionId: sectionKey };
          }
        }
        Object.keys(baseSectionMap).forEach((baseKey) => {
          if (baseSectionMap[baseKey] === oldKey) {
            baseSectionMap[baseKey] = sectionKey;
          }
        });
      }
    } else {
      sections.push({
        id: sectionKey,
        key: sectionKey,
        label: form.label,
        description: form.description,
      });
    }
    this.setData(
      {
        [`formState.${section}.sections`]: sections,
        [`formState.${section}.extras`]: extras,
        [`formState.${section}.baseSectionMap`]: baseSectionMap,
      },
      () => {
        this.refreshFormLayouts(section);
        this.persistSchemaChanges({ successMessage: "记录表已更新" });
      }
    );
    this.closeGroupModal();
  },

  onOpenGroupDrawer(e) {
    const { key, section } = e.currentTarget.dataset || {};
    if (this._groupTapLocked) return;
    const activeSection = section || this.data.activeSection;
    if (!["entry", "exit", "daily"].includes(activeSection)) return;
    this.setActiveGroup(activeSection, key || "");
    const layout = this.data.formLayouts[activeSection] || [];
    const fields = this.filterFieldsForGroup(layout, key || "");
    this.setData({
      groupDrawerVisible: true,
      groupDrawerTitle: this.lookupGroupLabel(activeSection, key || ""),
      groupDrawerCount: fields.length,
      groupDrawerFields: this.decorateDrawerFields(fields),
      activeDrawerGroupKey: key || "",
    });
  },

  setActiveGroup(section, key) {
    const cards = (this.data.formGroupCards[section] || []).map((card) => ({
      ...card,
      active: card.key === key,
      activeClass: card.key === key ? "group-card--active" : "",
    }));
    this.setData(
      {
        [`formGroupCards.${section}`]: cards,
      },
      () => {
        this.syncActiveSectionState();
      }
    );
  },

  closeGroupDrawer() {
    this.setData({
      groupDrawerVisible: false,
      groupDrawerFields: [],
      groupDrawerTitle: "",
      groupDrawerCount: 0,
      activeDrawerGroupKey: "",
    });
  },

  decorateDrawerFields(list = []) {
    return (list || []).map((item, index) => ({
      ...item,
      displayTypeLabel: this.data.extraTypeMap[item.type] || "单行文本",
      displayValueTypeLabel:
        this.data.valueTypeLabelMap[item.valueType] ||
        this.data.valueTypeLabelMap[item.type] ||
        "文本",
      y: index * this.data.fieldItemHeight,
    }));
  },

  refreshActiveDrawerFields() {
    if (!this.data.groupDrawerVisible) return;
    const section = this.data.activeSection;
    if (!["entry", "exit", "daily"].includes(section)) return;
    const layout = this.data.formLayouts[section] || [];
    const groupKey = this.data.activeDrawerGroupKey || "";
    const fields = this.filterFieldsForGroup(layout, groupKey);
    this.setData({
      groupDrawerCount: fields.length,
      groupDrawerFields: this.decorateDrawerFields(fields),
      groupDrawerTitle: this.lookupGroupLabel(section, groupKey),
    });
  },

  onDrawerFieldDragStart(e) {
    const { id } = e.currentTarget.dataset || {};
    if (!id) return;
    this.setData({ fieldDragId: id });
  },

  onDrawerFieldSort(e) {
    if (!e.detail || e.detail.source !== "touch") return;
    const { id } = e.currentTarget.dataset || {};
    if (!id) return;
    const { groupDrawerFields, fieldItemHeight } = this.data;
    if (!groupDrawerFields || !groupDrawerFields.length) return;
    const currentIndex = groupDrawerFields.findIndex((item) => item.id === id);
    if (currentIndex < 0) return;
    const targetY =
      typeof e.detail.y === "number"
        ? e.detail.y
        : groupDrawerFields[currentIndex].y;
    const targetIndex = Math.max(
      0,
      Math.min(
        Math.round(targetY / fieldItemHeight),
        groupDrawerFields.length - 1
      )
    );
    if (targetIndex === currentIndex) return;
    const reordered = [...groupDrawerFields];
    const [moved] = reordered.splice(currentIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    const laidOut = reordered.map((item, idx) => ({
      ...item,
      y: idx * fieldItemHeight,
    }));
    this.setData({ groupDrawerFields: laidOut });
  },

  onDrawerFieldDragEnd() {
    const section = this.data.activeSection;
    if (!["entry", "exit", "daily"].includes(section)) {
      this.setData({ fieldDragId: "" });
      return;
    }
    const ordered = (this.data.groupDrawerFields || [])
      .slice()
      .sort((a, b) => a.y - b.y);
    const orderedIds = ordered.map((item) => item.id);
    this.applyFieldOrder(
      section,
      orderedIds,
      this.data.formLayouts[section] || [],
      this.data.activeDrawerGroupKey || ""
    );
    const laidOut = ordered.map((item, idx) => ({
      ...item,
      y: idx * this.data.fieldItemHeight,
    }));
    this.setData({ groupDrawerFields: laidOut, fieldDragId: "" });
  },

  applyFieldOrder(section, orderedIds, layout = [], groupKey = "") {
    const state = this.data.formState[section] || {};
    const extras = Array.isArray(state.extras) ? state.extras.slice() : [];
    const order = Array.isArray(state.order) ? state.order.slice() : [];
    const baseDefs = speciesConfig.getBaseFieldDefinitions(section);
    const fallbackOrder = Object.keys(baseDefs);
    const currentOrder = order.length ? order : fallbackOrder;
    const fields = (layout || []).filter(
      (item) => item && item.nodeType !== "section"
    );
    const orderedExtras = [];
    const orderedBaseKeys = [];
    const extraMap = new Map();
    extras.forEach((ex, idx) => {
      extraMap.set(ex.__key || ex.key || idx, { ex, idx });
    });
    // 分组内的基础字段
    const baseKeysInGroup = new Set(
      fields
        .filter(
          (item) =>
            item.origin === "base" &&
            (item.sectionId || "") === (groupKey || "")
        )
        .map((item) => item.key)
    );
    // 按拖拽顺序收集当前分组的字段排列
    orderedIds.forEach((id) => {
      const node = fields.find((f) => f.id === id);
      if (!node) return;
      if (node.origin === "extra") {
        const found = extraMap.get(id) || extraMap.get(node.key);
        if (found)
          orderedExtras.push({ ...found.ex, sectionId: node.sectionId || "" });
      } else if (node.origin === "base") {
        if (node.key) orderedBaseKeys.push(node.key);
      }
    });
    // 追加分组外或未出现在排序列表中的字段，保持原有顺序
    extras.forEach((ex) => {
      if (!orderedExtras.find((item) => item.key === ex.key))
        orderedExtras.push(ex);
    });
    const preservedBase = currentOrder.filter(
      (key) => !baseKeysInGroup.has(key)
    );
    const nextBaseOrder = preservedBase.concat(orderedBaseKeys);
    const dedupBaseOrder = Array.from(new Set(nextBaseOrder));
    this.setData(
      {
        [`formState.${section}.extras`]: orderedExtras,
        [`formState.${section}.order`]: dedupBaseOrder,
      },
      () => {
        this.refreshFormLayouts(section);
        this.persistSchemaChanges({ successMessage: "", skipOverlay: true });
      }
    );
  },

  onDrawerFieldEdit(e) {
    const { origin, section, key, index } = e.currentTarget.dataset || {};
    const targetSection = ["entry", "exit", "daily"].includes(section)
      ? section
      : this.data.activeSection || "entry";
    if (origin === "base") {
      this.onEditBaseField({
        currentTarget: { dataset: { type: targetSection, key } },
      });
      return;
    }
    this.onEditCustomField({
      currentTarget: { dataset: { section: targetSection, index } },
    });
  },

  onDrawerFieldDelete(e) {
    const { origin, section, key, index } = e.currentTarget.dataset || {};
    const targetSection = ["entry", "exit", "daily"].includes(section)
      ? section
      : this.data.activeSection || "entry";
    if (origin === "base") {
      wx.showModal({
        title: "删除字段",
        content: "删除后将不可恢复，确认删除该字段吗？",
        confirmColor: "#ef4444",
        success: (res) => {
          if (!res.confirm) return;
          this.deleteBaseField(targetSection, key);
        },
      });
      return;
    }
    this.onRemoveExtra({
      currentTarget: { dataset: { section: targetSection, index } },
    });
  },

  deleteBaseField(section, key) {
    if (!["entry", "exit", "daily"].includes(section) || !key) return;
    const state = this.data.formState[section] || {};
    const disabledSet = new Set(
      (Array.isArray(state.disabledBases) ? state.disabledBases : []).filter(
        Boolean
      )
    );
    if (disabledSet.has(key)) return;
    disabledSet.add(key);
    const overrides = { ...(state.overrides || {}) };
    if (overrides[key]) delete overrides[key];
    const baseSectionMap = { ...(state.baseSectionMap || {}) };
    if (baseSectionMap[key] !== undefined) delete baseSectionMap[key];
    const order = (Array.isArray(state.order) ? state.order : []).filter(
      (item) => item !== key
    );
    this.setData(
      {
        [`formState.${section}.disabledBases`]: Array.from(disabledSet),
        [`formState.${section}.overrides`]: overrides,
        [`formState.${section}.baseSectionMap`]: baseSectionMap,
        [`formState.${section}.order`]: order,
      },
      () => {
        this.refreshFormLayouts(section);
        this.persistSchemaChanges({ successMessage: "字段已删除" });
      }
    );
  },

  lookupGroupLabel(section, key) {
    const cards = this.data.formGroupCards[section] || [];
    const target = cards.find((item) => (item.key || "") === (key || ""));
    if (target) return target.label;
    if (!key) return "未分组字段";
    return "未命名记录表";
  },

  onDrawerAddField() {
    const section = this.data.activeSection || "entry";
    this.openFieldModalForItem(section, {
      origin: "create",
      key: "",
      label: "",
      placeholder: "",
      required: false,
      type: "text",
      valueType: "text",
      defaultValue: "",
      sectionId: this.data.activeDrawerGroupKey || "",
    });
  },

  filterFieldsForGroup(layout = [], key = "") {
    const normalized = key ? key.trim() : "";
    return (layout || []).filter((item) => {
      if (!item || item.nodeType === "section") return false;
      const sectionId =
        item.sectionId && item.sectionId.trim() ? item.sectionId.trim() : "";
      return normalized ? sectionId === normalized : !sectionId;
    });
  },

  onAddCustomField(e) {
    const { section } = e.currentTarget.dataset || {};
    const targetSection = ["entry", "exit", "daily"].includes(section)
      ? section
      : this.data.activeSection || "entry";
    this.openFieldModalForItem(targetSection, {
      origin: "create",
      key: "",
      label: "",
      placeholder: "",
      required: false,
      type: "text",
      valueType: "text",
      defaultValue: "",
      sectionId: this.data.activeDrawerGroupKey || "",
    });
  },

  openFieldModalForItem(section, payload = {}) {
    if (!["entry", "exit", "daily"].includes(section)) return;
    const origin = payload.origin || "custom";
    const resolvedType =
      payload.type ||
      (origin === "base" ? deduceBaseType(payload.key || "") : "text");
    const typeIndex = Math.max(
      0,
      this.data.fieldTypeOptions.findIndex(
        (item) => item.value === resolvedType
      )
    );
    let sectionId = "";
    if (origin === "base" && payload.key) {
      const baseMap =
        (this.data.formState[section] &&
          this.data.formState[section].baseSectionMap) ||
        {};
      sectionId = baseMap[payload.key] || "";
    } else if (payload.sectionId) {
      sectionId = payload.sectionId;
    } else if (payload.groupId) {
      sectionId = payload.groupId;
    }
    const groupOptions = this.getGroupOptions(section);
    let groupIndex = groupOptions.findIndex((opt) => opt.id === sectionId);
    if (groupIndex < 0) groupIndex = 0;
    const groupLabel =
      groupOptions[groupIndex] && groupOptions[groupIndex].label
        ? groupOptions[groupIndex].label
        : "不分组";
    const resolvedValueType =
      payload.valueType ||
      (origin === "base" ? resolvedType : payload.type || resolvedType) ||
      "text";
    const valueTypeIndex = Math.max(
      0,
      this.data.fieldValueTypeOptions.findIndex(
        (item) => item.value === resolvedValueType
      )
    );
    const typeLabel =
      this.data.fieldTypeOptions[typeIndex] &&
      this.data.fieldTypeOptions[typeIndex].text
        ? this.data.fieldTypeOptions[typeIndex].text
        : "";
    const valueTypeLabel =
      this.data.fieldValueTypeOptions[valueTypeIndex] &&
      this.data.fieldValueTypeOptions[valueTypeIndex].text
        ? this.data.fieldValueTypeOptions[valueTypeIndex].text
        : "";
    const defaultValue =
      payload.defaultValue !== undefined ? payload.defaultValue : "";
    this.setData({
      fieldModalVisible: true,
      fieldModalMode:
        origin === "base"
          ? "edit-base"
          : origin === "create"
          ? "create"
          : "edit",
      fieldModalSection: section,
      fieldModalIndex:
        origin === "custom" && payload.index !== undefined
          ? Number(payload.index)
          : -1,
      fieldModalKey: payload.key || "",
      fieldTypeIndex: typeIndex,
      fieldValueTypeIndex: valueTypeIndex,
      fieldModalForm: {
        key: payload.key || "",
        label: payload.label || "",
        placeholder: payload.placeholder || "",
        required: !!payload.required,
        type: resolvedType || "text",
        valueType: resolvedValueType,
        defaultValue,
        sectionId,
      },
      fieldGroupOptions: groupOptions,
      fieldGroupIndex: groupIndex,
      fieldGroupLabel: groupLabel,
      fieldTypeLabel: typeLabel,
      fieldValueTypeLabel: valueTypeLabel,
      fieldModalKeyReadonly: origin === "base",
    });
  },

  closeFieldModal() {
    this.setData({
      fieldModalVisible: false,
      fieldModalKey: "",
      fieldModalIndex: -1,
      fieldModalKeyReadonly: false,
    });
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

  onFieldModalTypePick(e) {
    const index = Number(e.detail.value);
    const option = this.data.fieldTypeOptions[index];
    if (!option) return;
    this.setData({
      fieldModalForm: { ...this.data.fieldModalForm, type: option.value },
      fieldTypeIndex: index,
      fieldTypeLabel: option.text || "",
    });
  },

  onFieldValueTypePick(e) {
    const index = Number(e.detail.value);
    const option = this.data.fieldValueTypeOptions[index];
    if (!option) return;
    this.setData({
      fieldModalForm: { ...this.data.fieldModalForm, valueType: option.value },
      fieldValueTypeIndex: index,
      fieldValueTypeLabel: option.text || "",
    });
  },

  onFieldGroupPick(e) {
    const index = Number(e.detail.value);
    const option = this.data.fieldGroupOptions[index];
    if (!option) return;
    this.setData({
      fieldGroupIndex: index,
      fieldGroupLabel: option.label || "不分组",
      fieldModalForm: { ...this.data.fieldModalForm, sectionId: option.id },
    });
  },

  onFieldModalSave() {
    const section = this.data.fieldModalSection;
    if (!["entry", "exit", "daily"].includes(section)) {
      this.closeFieldModal();
      return;
    }
    const form = {
      label: this.data.fieldModalForm.label
        ? this.data.fieldModalForm.label.trim()
        : "",
      placeholder: this.data.fieldModalForm.placeholder
        ? this.data.fieldModalForm.placeholder.trim()
        : "",
      required: !!this.data.fieldModalForm.required,
      type: this.data.fieldModalForm.type || "text",
      valueType:
        this.data.fieldModalForm.valueType ||
        this.data.fieldModalForm.type ||
        "text",
      defaultValue:
        this.data.fieldModalForm.defaultValue !== undefined
          ? this.data.fieldModalForm.defaultValue
          : "",
      sectionId: this.data.fieldModalForm.sectionId || "",
    };
    if (!form.label) {
      wx.showToast({ title: "请输入字段名称", icon: "none" });
      return;
    }
    form.key =
      (this.data.fieldModalForm.key &&
        this.data.fieldModalForm.key.trim()) ||
      (this.data.fieldModalMode === "edit-base" && this.data.fieldModalKey
        ? this.data.fieldModalKey
        : deriveFieldKeyFromLabel(form.label));
    if (this.data.fieldModalMode === "edit-base" && this.data.fieldModalKey) {
      this.applyFieldToSection(section, this.data.fieldModalKey, form);
    } else if (
      this.data.fieldModalMode === "edit" &&
      this.data.fieldModalIndex > -1
    ) {
      this.applyFieldToSection(
        section,
        this.data.fieldModalKey,
        form,
        this.data.fieldModalIndex
      );
    } else {
      this.addCustomField(section, form);
    }
    this.closeFieldModal();
  },

  addCustomField(section, form) {
    const list = (this.data.formState[section].extras || []).slice();
    list.push({
      key: form.key,
      label: form.label,
      placeholder: form.placeholder,
      required: form.required,
      type: form.type,
      valueType: form.valueType || form.type || "text",
      defaultValue: form.defaultValue !== undefined ? form.defaultValue : "",
      rows: 3,
      options: [],
      __key: nextExtraKey(section),
      sectionId: form.sectionId || "",
    });
    this.setData({ [`formState.${section}.extras`]: list }, () => {
      this.refreshFormLayouts(section);
      this.persistSchemaChanges({ successMessage: "字段已更新" });
    });
  },

  applyFieldToSection(section, key, form, customIndex = -1) {
    const state = this.data.formState[section];
    if (!state) return;
    if (customIndex !== undefined && customIndex > -1) {
      const list = (state.extras || []).slice();
      if (!list[customIndex]) return;
      list[customIndex] = {
        ...list[customIndex],
        key: form.key || list[customIndex].key,
        label: form.label,
        placeholder: form.placeholder,
        required: form.required,
        type: form.type,
        valueType: form.valueType || form.type || "text",
        defaultValue: form.defaultValue !== undefined ? form.defaultValue : "",
        sectionId: form.sectionId || "",
      };
      this.setData({ [`formState.${section}.extras`]: list }, () => {
        this.refreshFormLayouts(section);
        this.persistSchemaChanges({ successMessage: "字段已更新" });
      });
      return;
    }
    const overrides = { ...(state.overrides || {}) };
    const baseSectionMap = { ...(state.baseSectionMap || {}) };
    overrides[key] = {
      ...overrides[key],
      label: form.label || key,
      placeholder: form.placeholder || "",
      required: form.required,
      type: form.type,
      valueType: form.valueType || form.type || "text",
      defaultValue: form.defaultValue !== undefined ? form.defaultValue : "",
    };
    baseSectionMap[key] = form.sectionId || "";
    this.setData(
      {
        [`formState.${section}.overrides`]: overrides,
        [`formState.${section}.baseSectionMap`]: baseSectionMap,
      },
      () => {
        this.refreshFormLayouts(section);
        this.persistSchemaChanges({ successMessage: "字段已更新" });
      }
    );
  },

  onEditCustomField(e) {
    const { section, index } = e.currentTarget.dataset || {};
    if (!["entry", "exit", "daily"].includes(section) || index === undefined)
      return;
    const idx = Number(index);
    if (!Number.isFinite(idx)) return;
    const list = this.data.formState[section].extras || [];
    const target = list[idx];
    if (!target) return;
    this.openFieldModalForItem(section, {
      origin: "custom",
      index: idx,
      key: target.key || "",
      label: target.label || "",
      placeholder: target.placeholder || "",
      required: !!target.required,
      type: target.type || "text",
      valueType: target.valueType || target.type || "text",
      defaultValue:
        target.defaultValue !== undefined ? target.defaultValue : "",
      sectionId: target.sectionId || "",
    });
  },

  onCustomFieldSwitch(e) {
    const { section, index } = e.currentTarget.dataset || {};
    if (!["entry", "exit", "daily"].includes(section) || index === undefined)
      return;
    const idx = Number(index);
    if (!Number.isFinite(idx)) return;
    const list = (this.data.formState[section].extras || []).slice();
    if (!list[idx]) return;
    const value =
      e.detail &&
      typeof e.detail === "object" &&
      e.detail.hasOwnProperty("value")
        ? !!e.detail.value
        : !!e.detail;
    list[idx] = { ...list[idx], required: value };
    this.setData({ [`formState.${section}.extras`]: list }, () => {
      this.refreshFormLayouts(section);
      this.persistSchemaChanges({ successMessage: "字段已更新" });
    });
  },

  onRemoveExtra(e) {
    const { section, index } = e.currentTarget.dataset || {};
    if (!["entry", "exit", "daily"].includes(section) || index === undefined)
      return;
    const idx = Number(index);
    if (!Number.isFinite(idx)) return;
    const list = (this.data.formState[section].extras || []).slice();
    list.splice(idx, 1);
    this.setData({ [`formState.${section}.extras`]: list }, () => {
      this.refreshFormLayouts(section);
      this.persistSchemaChanges({ successMessage: "字段已删除" });
    });
  },

  onEditBaseField(e) {
    const { type, key } = e.currentTarget.dataset || {};
    if (!["entry", "exit", "daily"].includes(type) || !key) return;
    const overrides =
      (this.data.formState[type] && this.data.formState[type].overrides) || {};
    const target = overrides[key] || {};
    this.openFieldModalForItem(type, {
      origin: "base",
      key,
      label: target.label || key,
      placeholder: target.placeholder || "",
      required: target.required !== undefined ? !!target.required : false,
      type: target.type || deduceBaseType(key),
      valueType: target.valueType || target.type || deduceBaseType(key),
      defaultValue:
        target.defaultValue !== undefined ? target.defaultValue : "",
    });
  },

  filterFieldsForGroup(layout = [], key = "") {
    const normalized = key ? key.trim() : "";
    return (layout || []).filter((item) => {
      if (!item || item.nodeType === "section") return false;
      const sectionId =
        item.sectionId && item.sectionId.trim() ? item.sectionId.trim() : "";
      return normalized ? sectionId === normalized : !sectionId;
    });
  },

  onSubmitForm() {
    this.persistSchemaChanges({ successMessage: "配置已更新" });
  },

  buildTemplateApplyOptions() {
    const options = [];
    const categories = this.data.categories || [];
    categories.forEach((cat) => {
      const base = this.categoryTemplateMap && this.categoryTemplateMap[cat.id];
      if (base) {
        options.push({
          value: `category:${cat.id}`,
          scope: "category",
          templateId: base._id || base.id || "",
          label: `[大类] ${cat.name}`,
          description: base.description || "默认模板",
          counts: base.counts || {},
          countsText: formatTemplateCounts(base.counts || {}),
          template: {
            entrySchema: base.entrySchema || [],
            exitSchema: base.exitSchema || [],
            dailySchema: base.dailySchema || [],
          },
        });
      }
    });
    (this.speciesTemplateMeta || []).forEach((item) => {
      options.push({
        value: `species:${item._id || item.id}`,
        scope: "species",
        templateId: item._id || item.id || "",
        label: `[物种] ${item.speciesName || item.name || "未命名模板"}`,
        description: item.description || "",
        counts: item.counts || {},
        countsText: formatTemplateCounts(item.counts || {}),
        template: {
          entrySchema: item.entrySchema || [],
          exitSchema: item.exitSchema || [],
          dailySchema: item.dailySchema || [],
        },
      });
    });
    return options;
  },

  async onApplyTemplate() {
    if (!this.data.speciesId) {
      wx.showToast({ title: "缺少物种信息", icon: "none" });
      return;
    }
    wx.showLoading({ title: "加载模板", mask: true });
    try {
      await this.refreshTemplateMeta({ force: true });
    } catch (err) {
      console.warn("load latest template meta failed", err);
    } finally {
      wx.hideLoading();
    }
    const options = this.buildTemplateApplyOptions();
    if (!options.length) {
      wx.showToast({ title: "暂无模板可用", icon: "none" });
      return;
    }
    this.setData({
      templatePickerVisible: true,
      templatePickerOptions: options,
      templatePickerSelected: options[0].value,
    });
  },

  closeTemplatePicker() {
    this.setData({ templatePickerVisible: false });
  },

  onTemplatePickerChange(e) {
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    this.setData({ templatePickerSelected: value });
  },

  onTemplatePickerApply() {
    if (!this.data.templatePickerSelected) return;
    const selected = this.data.templatePickerOptions.find(
      (opt) => opt.value === this.data.templatePickerSelected
    );
    if (!selected || !selected.template) {
      wx.showToast({ title: "模板配置缺失", icon: "none" });
      return;
    }
    const entryState = normalizeSectionAssignmentsForState(
      decomposeSchema(selected.template.entrySchema, "entry")
    );
    const exitState = normalizeSectionAssignmentsForState(
      decomposeSchema(selected.template.exitSchema, "exit")
    );
    const dailyState = normalizeSectionAssignmentsForState(
      decomposeSchema(selected.template.dailySchema, "daily")
    );
    this.setData(
      {
        formState: {
          entry: entryState,
          exit: exitState,
          daily: dailyState,
        },
        templatePickerVisible: false,
      },
      () => {
        this.refreshFormLayouts();
        this.syncActiveSectionState();
        this.updateSchemaCounts();
        this.updatePreviewSchema();
        this.persistSchemaChanges({ successMessage: "模板已套用" });
      }
    );
  },

  onGoBack() {
    wx.navigateBack({ delta: 1 });
  },

  persistSchemaChanges(options = {}) {
    const {
      successMessage = "配置已更新",
      silent = false,
      skipOverlay = false,
    } = options || {};
    if (this.data.saving) {
      this._pendingSchemaSaveOptions = options;
      return Promise.resolve(false);
    }
    const speciesId = this.data.speciesId;
    if (!speciesId) {
      wx.showToast({ title: "缺少物种信息", icon: "none" });
      return Promise.resolve(false);
    }
    const name = this.data.formContext.name
      ? this.data.formContext.name.trim()
      : "";
    if (!name) {
      wx.showToast({ title: "物种缺少名称", icon: "none" });
      return Promise.resolve(false);
    }
    const code = this.data.formContext.code
      ? this.data.formContext.code.trim()
      : name;
    const entrySchema = buildSchemaFromState(
      "entry",
      this.data.formState.entry
    );
    const exitSchema = buildSchemaFromState("exit", this.data.formState.exit);
    const dailySchema = buildSchemaFromState(
      "daily",
      this.data.formState.daily
    );
    const category =
      this.data.formContext.categoryId || this.routeOptions.category || "";
    const useOverlay = !skipOverlay;
    if (useOverlay) {
      this.setData({ saving: true });
    }
    return resources
      .saveSpecies({
        id: speciesId,
        tenantId: this.data.tenantId,
        category,
        name,
        code: code || name,
        entrySchema,
        exitSchema,
        dailySchema,
      })
      .then(() => {
        if (!silent && successMessage) {
          wx.showToast({ title: successMessage });
        }
        resources.refreshResourceTree(this.data.tenantId).catch(() => {});
        return true;
      })
      .catch((err) => {
        console.warn("save species schema failed", err);
        wx.showToast({
          title: err && err.message ? err.message : "保存失败",
          icon: "none",
        });
        return false;
      })
      .finally(() => {
        if (useOverlay) {
          this.setData({ saving: false });
        }
        if (this._pendingSchemaSaveOptions) {
          const queuedOptions = this._pendingSchemaSaveOptions;
          this._pendingSchemaSaveOptions = null;
          this.persistSchemaChanges(queuedOptions);
        }
      });
  },

  noop() {},
});
