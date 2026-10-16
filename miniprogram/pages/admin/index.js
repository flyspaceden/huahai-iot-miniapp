const storage = require("../../services/storage");
const cloud = require("../../services/cloud");
const resources = require("../../services/resources");
const layout = require("../../utils/layout");

const ROLE_SUPER_ADMIN = "super_admin";
const ROLE_TENANT_ADMIN = "tenant_admin";
const ROLE_MANAGER = "manager";
const ROLE_STAFF = "staff";

function createEmptyRoleGrouped() {
  return {
    [ROLE_SUPER_ADMIN]: [],
    [ROLE_TENANT_ADMIN]: [],
    [ROLE_MANAGER]: [],
    [ROLE_STAFF]: [],
  };
}

function extractLastNumber(text) {
  if (!text || typeof text !== "string") return null;
  const match = text.match(/(\d+)(?!.*\d)/);
  if (!match || !match[1]) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

function resolveGroupOrder(doc, fallbackOrder) {
  if (doc && Number.isFinite(doc.order) && doc.order > 0) return doc.order;
  if (doc && doc.code) {
    const codeNum = extractLastNumber(doc.code);
    if (codeNum && codeNum > 0) return codeNum;
  }
  if (doc && doc.id) {
    const idNum = extractLastNumber(doc.id);
    if (idNum && idNum > 0) return idNum;
  }
  if (doc && doc.name) {
    const nameNum = extractLastNumber(doc.name);
    if (nameNum && nameNum > 0) return nameNum;
  }
  return fallbackOrder;
}

function resolveUnitOrder(doc, fallbackOrder) {
  if (doc && Number.isFinite(doc.order) && doc.order > 0) return doc.order;
  if (doc && doc.code) {
    const codeNum = extractLastNumber(doc.code);
    if (codeNum && codeNum > 0) return codeNum;
  }
  if (doc && doc.id) {
    const idNum = extractLastNumber(doc.id);
    if (idNum && idNum > 0) return idNum;
  }
  if (doc && doc.name) {
    const nameNum = extractLastNumber(doc.name);
    if (nameNum && nameNum > 0) return nameNum;
  }
  return fallbackOrder;
}

function defaultGroupName(index) {
  return `第${index}组`;
}

function defaultUnitName(index) {
  return `单元${index}`;
}

const ZH_REGEXP = /[\u4e00-\u9fa5]/;

function resolveErrorMessage(err, fallback = "操作失败") {
  if (!err) return fallback;
  const code = err.code || err.errCode || "";
  const codeMap = {
    TENANT_REQUIRED: "请先选择授权企业",
    TENANT_MISMATCH: "目标数据不属于当前授权企业",
    GROUP_NAME_REQUIRED: "管理组名称不能为空",
    GROUP_SPECIES_REQUIRED: "请选择所属物种",
    UNIT_GROUP_REQUIRED: "请选择管理组",
    UNIT_SPECIES_REQUIRED: "请选择物种",
    NOT_AUTHORIZED_SUPER: "仅超级管理员可执行该操作",
    MANAGER_ONLY_STAFF: "经理只能分配员工权限",
    USER_ROLE_OPENID_REQUIRED: "缺少员工身份信息",
  };
  if (code && codeMap[code]) return codeMap[code];
  const msg = err.message || err.errMsg || "";
  if (/permission denied/i.test(msg)) return "暂无操作权限";
  if (msg && ZH_REGEXP.test(msg)) return msg;
  return fallback;
}

Page({
  data: {
    loading: true,
    saving: false,
    openid: "",
    roleInfo: null,
    roleLabel: "",
    isSuperAdmin: false,
    isTenantAdmin: false,
    isManager: false,
    tree: null,
    speciesOptions: [],
    groupOptions: [],
    availableUnitGroups: [],
    speciesForm: { id: "", name: "", code: "" },
    groupForm: { id: "", speciesId: "", name: "", description: "" },
    unitForm: {
      id: "",
      speciesId: "",
      groupId: "",
      code: "",
      name: "",
      location: "",
      status: "inactive",
      notes: "",
    },
    groupSpeciesIndex: -1,
    unitSpeciesIndex: -1,
    unitGroupIndex: -1,
    currentView: "loading",
    superAdminStats: { tenants: 0, superAdmins: 0, species: 0 },
    superAdminDashboardLoading: false,
    superAdminModalVisible: false,
    superAdminModalLoading: false,
    superAdminList: [],
    superAdminSearchKeyword: "",
    superAdminSearchResults: [],
    tenantDirectoryLoading: false,
    tenantDirectoryList: [],
    tenantModalVisible: false,
    tenantModalMode: "create",
    message: "",
    tenantOptions: [],
    tenantLoading: false,
    currentTenantId: "",
    currentTenantName: "",
    tenantForm: { id: "", name: "", description: "", disabled: false },
    tenantSaving: false,
    tenantDisabled: false,
    tenantWorkspaceStats: {
      managers: 0,
      staff: 0,
      groups: 0,
      units: 0,
      unassigned: 0,
    },
    workspaceTabs: [
      { key: "overview", label: "概览" },
      { key: "management", label: "配置" },
    ],
    activeWorkspaceTab: "overview",
    workspaceOverview: {
      species: [],
      groups: [],
      units: [],
    },
    roleList: [],
    roleListLoading: false,
    roleListHasMore: false,
    roleListOffset: 0,
    roleSearch: "",
    roleSaving: false,
    roleForm: {
      openid: "",
      nickname: "",
      role: ROLE_STAFF,
      tenantId: "",
      assignedGroupIds: [],
      assignedUnitIds: [],
    },
    roleAvailableUnits: [],
    roleEditingOpenid: "",
    roleTenantIndex: -1,
    roleFormTenantName: "",
    roleTabs: [],
    activeRoleTab: "",
    roleListGrouped: createEmptyRoleGrouped(),
    roleTabViews: [],
    showRolePopup: false,
    formMode: "create",
    roleGroupSelectAll: false,
    roleUnitSelectAll: false,
    roleLabelMap: {
      [ROLE_SUPER_ADMIN]: "超级管理员",
      [ROLE_TENANT_ADMIN]: "总管理员",
      [ROLE_MANAGER]: "经理",
      [ROLE_STAFF]: "员工",
    },
    userSearchKeyword: "",
    userSearchResults: [],
    userSearchLoading: false,
    bulkSpeciesIndex: -1,
    bulkConfig: {
      speciesId: "",
      groupCount: 0,
      unitCount: 0,
      groupCountInput: "",
      unitCountInput: "",
      assignments: {},
      groupList: [],
      unitOptions: [],
    },
    popupHeights: layout.getPopupHeights(),
    bulkSaving: false,
    ROLE_SUPER_ADMIN,
    ROLE_TENANT_ADMIN,
    ROLE_MANAGER,
    ROLE_STAFF,
  },
  async onLoad(options = {}) {
    this.pendingInitialView = options.view || "";
    this.pendingInitialTenantId = options.tenantId
      ? decodeURIComponent(options.tenantId)
      : "";
    this.pendingInitialTenantName = options.tenantName
      ? decodeURIComponent(options.tenantName)
      : "";
    await this.ensureOpenid();
    await this.loadRoleAndData();
  },
  onShow() {
    if (!this._hasShownOnce) {
      this._hasShownOnce = true;
      return;
    }
    if (this._pendingTenantDirectoryRefresh) {
      this._pendingTenantDirectoryRefresh = false;
      this.loadTenantDirectory({ forceRefresh: true });
    }
  },
  async ensureOpenid() {
    if (this.data.openid) return this.data.openid;
    const cached = storage.getLocalUser() || {};
    let openid = cached.openid || "";
    if (!openid) {
      try {
        openid = await cloud.loginAndEnsureUser(cached.profile || null);
        storage.setLocalUser({ ...cached, openid });
      } catch (err) {
        console.warn("ensure openid failed", err);
        openid = "";
      }
    }
    this.setData({ openid });
    return openid;
  },
  async loadRoleAndData() {
    const openid = await this.ensureOpenid();
    if (!openid) {
      this.setData({ loading: false, message: "请先登录账号" });
      return;
    }
    const role = await resources.getUserRole(openid);
    const roleCode = role.role || ROLE_STAFF;
    if (roleCode !== ROLE_SUPER_ADMIN) {
      this.redirectToCompanyForRole(role);
      return;
    }
    const currentView = this.determineCurrentView(roleCode);
    if (currentView === "blocked") {
      this.redirectToBlocker();
      return;
    }
    const isSuperAdmin = roleCode === ROLE_SUPER_ADMIN;
    const isTenantAdmin = roleCode === ROLE_TENANT_ADMIN;
    const isManager = roleCode === ROLE_MANAGER;
    const tabs = this.buildRoleTabs(roleCode);
    const activeRoleTab = tabs.length ? tabs[0].key : ROLE_STAFF;
    this.setData(
      {
        roleInfo: role,
        isSuperAdmin,
        isTenantAdmin,
        isManager,
        currentView,
        roleLabel: this.getRoleLabel(roleCode),
        roleTabs: tabs,
        activeRoleTab,
        message: "",
      },
      () => {
        this.updateRoleTabViews(tabs, this.data.roleListGrouped);
      }
    );
    if (currentView === "super-admin") {
      await this.initSuperAdminView();
      this.pendingInitialView = "";
      return;
    }

    if (isSuperAdmin && currentView === "tenant-directory") {
      await this.initSuperAdminView();
      this.openTenantDirectory();
      this.pendingInitialView = "";
      this.pendingInitialTenantId = "";
      this.pendingInitialTenantName = "";
      return;
    }

    if (isSuperAdmin && currentView === "tenant-workspace") {
      await this.initSuperAdminView();
      const tenantId =
        this.pendingInitialTenantId || this.data.currentTenantId || "";
      if (!tenantId) {
        wx.showToast({ title: "请先选择授权企业", icon: "none" });
        this.openTenantDirectory();
        this.pendingInitialView = "";
        return;
      }
      const tenantName =
        this.pendingInitialTenantName ||
        this.resolveTenantName(tenantId) ||
        tenantId;
      this.setData({
        currentTenantId: tenantId,
        currentTenantName: tenantName,
        currentView: "tenant-workspace",
      });
      this.pendingInitialView = "";
      this.pendingInitialTenantId = "";
      this.pendingInitialTenantName = "";
      await this.loadResourcesForTenant(tenantId, true);
      return;
    }

    await this.loadTenantOptions();
    const tenantId = role.tenantId || "";
    if (!tenantId) {
      this.setData({
        loading: false,
        message: "尚未被分配授权企业，请联系超级管理员",
      });
      return;
    }
    this.setData({
      currentTenantId: tenantId,
      currentTenantName: this.resolveTenantName(tenantId) || tenantId,
    });
    await this.loadResourcesForTenant(tenantId, true);
  },
  determineCurrentView(roleCode) {
    if (roleCode === ROLE_SUPER_ADMIN) {
      if (this.pendingInitialView === "tenant-directory") {
        return "tenant-directory";
      }
      if (this.pendingInitialView === "tenant-workspace") {
        return "tenant-workspace";
      }
      return "super-admin";
    }
    if (roleCode === ROLE_TENANT_ADMIN || roleCode === ROLE_MANAGER) {
      return "tenant-workspace";
    }
    return "blocked";
  },
  redirectToBlocker() {
    if (this._redirectingToBlocker) return;
    this._redirectingToBlocker = true;
    wx.redirectTo({ url: "/pages/admin/blocker/index" });
  },
  async loadTenantOptions() {
    this.setData({ tenantLoading: true });
    let options = [];
    try {
      const res = await resources.listTenants({});
      const list = Array.isArray(res.list) ? res.list : [];
      options = list
        .map((item) => ({
          id: item._id || item.id || "",
          name: item.name || "",
          description: item.description || "",
          disabled: !!item.disabled,
        }))
        .filter((item) => item.id);
      const preferredTenant =
        this.data.roleForm.tenantId || this.data.currentTenantId || "";
      const roleTenantIndex = options.findIndex(
        (option) => option.id === preferredTenant
      );
      const roleFormTenantName = preferredTenant
        ? this.resolveTenantName(preferredTenant) || preferredTenant
        : "";
      this.setData({
        tenantOptions: options,
        roleTenantIndex,
        roleFormTenantName,
      });
      if (this.data.currentTenantId) {
        const meta = options.find(
          (option) => option.id === this.data.currentTenantId
        );
        if (meta) {
          this.setData({ tenantDisabled: !!meta.disabled });
        }
      }
    } catch (err) {
      const msg = err && err.errMsg ? err.errMsg : (err && err.message) || "";
      if (msg.includes("not exist")) {
        this.setData({ tenantOptions: [], roleTenantIndex: -1 });
      } else {
        console.warn("load tenants failed", err);
        wx.showToast({
          title: resolveErrorMessage(err, "授权企业加载失败"),
          icon: "none",
        });
      }
    } finally {
      this.setData({ tenantLoading: false });
    }
    return options;
  },
  resolveTenantName(id) {
    if (!id) return "";
    const option = (this.data.tenantOptions || []).find(
      (item) => item && (item.id === id || item._id === id)
    );
    return option ? option.name || id : id;
  },
  resolveTenantMeta(id) {
    if (!id) return null;
    const directory = (this.data.tenantDirectoryList || []).find(
      (item) => item && (item.id === id || item._id === id)
    );
    if (directory) return directory;
    const option = (this.data.tenantOptions || []).find(
      (item) => item && (item.id === id || item._id === id)
    );
    return option || null;
  },
  onSelectTenant(e) {
    const index = Number(this.getEventValue(e));
    if (Number.isNaN(index)) return;
    const option = (this.data.tenantOptions || [])[index];
    if (!option) return;
    const tenantId = option.id;
    this.loadResourcesForTenant(tenantId, true);
  },
  onTenantFormInput(e) {
    const name =
      e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.name
        : "";
    if (!name) return;
    const value = this.getEventValue(e);
    this.setData({ [`tenantForm.${name}`]: value });
  },
  async onSaveTenant() {
    if (this.data.tenantSaving) return;
    const name = (this.data.tenantForm.name || "").trim();
    if (!name) {
      wx.showToast({ title: "请填写授权企业名称", icon: "none" });
      return;
    }
    const payload = {
      id: this.data.tenantForm.id || "",
      name,
      description: (this.data.tenantForm.description || "").trim(),
      disabled: !!this.data.tenantForm.disabled,
    };
    this.setData({ tenantSaving: true });
    try {
      const res = await resources.saveTenant(payload);
      wx.showToast({ title: "授权企业已保存" });
      const tenantId =
        res && (res._id || res.id) ? res._id || res.id : payload.id;
      await this.loadTenantOptions();
      await this.loadSuperAdminStats();
      if (this.data.currentView === "tenant-directory") {
        await this.loadTenantDirectory();
      }
      if (this.data.tenantModalVisible) {
        this.onTenantModalClose();
      } else {
        this.setData({
          tenantForm: { id: "", name: "", description: "", disabled: false },
        });
      }
      if (tenantId && this.data.currentView === "tenant-workspace") {
        if (payload.disabled) {
          wx.showToast({ title: "该授权企业已禁用", icon: "none" });
        } else {
          const tenantName = this.resolveTenantName(tenantId) || name;
          this.setData({
            currentTenantId: tenantId,
            currentTenantName: tenantName,
          });
          this.onRoleReset();
          await this.loadResourcesForTenant(tenantId, true);
        }
      }
    } catch (err) {
      console.error("save tenant failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "保存失败"),
        icon: "none",
      });
    } finally {
      this.setData({ tenantSaving: false });
    }
  },
  getRoleLabel(role) {
    switch (role) {
      case ROLE_SUPER_ADMIN:
        return "超级管理员";
      case ROLE_TENANT_ADMIN:
        return "总管理员";
      case ROLE_MANAGER:
        return "经理";
      default:
        return "员工";
    }
  },
  buildRoleTabs(roleCode) {
    const tabs = [];
    if (roleCode === ROLE_SUPER_ADMIN) {
      tabs.push({ key: ROLE_TENANT_ADMIN, label: "总管理员" });
      tabs.push({ key: ROLE_MANAGER, label: "经理" });
      tabs.push({ key: ROLE_STAFF, label: "员工" });
      tabs.push({ key: ROLE_SUPER_ADMIN, label: "超级管理员" });
      return tabs.map((tab) => ({ ...tab, canAssign: true }));
    }
    if (roleCode === ROLE_TENANT_ADMIN) {
      tabs.push({ key: ROLE_MANAGER, label: "经理" });
      tabs.push({ key: ROLE_STAFF, label: "员工" });
      return tabs.map((tab) => ({
        ...tab,
        canAssign: [ROLE_MANAGER, ROLE_STAFF].includes(tab.key),
      }));
    }
    if (roleCode === ROLE_MANAGER) {
      tabs.push({ key: ROLE_STAFF, label: "员工" });
      return tabs.map((tab) => ({ ...tab, canAssign: tab.key === ROLE_STAFF }));
    }
    return [{ key: ROLE_STAFF, label: "员工", canAssign: false }];
  },
  updateRoleTabViews(customTabs = null, customGrouped = null) {
    const tabs = customTabs || this.data.roleTabs || [];
    if (!Array.isArray(tabs)) return;
    const groupedRaw = customGrouped || this.data.roleListGrouped || {};
    const views = tabs.map((tab) => {
      const members = groupedRaw[tab.key] || [];
      return {
        ...tab,
        canAssign: this.canAssignRole(tab.key),
        members,
        count: members.length,
      };
    });
    this.setData({ roleTabViews: views });
  },
  canAssignRole(roleKey) {
    if (this.data.isSuperAdmin) return true;
    if (this.data.isTenantAdmin)
      return [ROLE_MANAGER, ROLE_STAFF].includes(roleKey);
    if (this.data.isManager) return roleKey === ROLE_STAFF;
    return false;
  },
  buildRoleGrouped(list) {
    const grouped = createEmptyRoleGrouped();
    (list || []).forEach((item) => {
      if (!item) return;
      const role = item.role || ROLE_STAFF;
      if (!grouped[role]) grouped[role] = [];
      grouped[role].push(item);
    });
    return grouped;
  },
  async initSuperAdminView() {
    wx.setNavigationBarTitle({ title: "管理员设置" });
    this.setData({ currentView: "super-admin" });
    try {
      await this.loadTenantOptions();
      await this.loadSuperAdminStats();
    } finally {
      this.setData({ loading: false });
    }
  },
  async loadSuperAdminStats() {
    this.setData({ superAdminDashboardLoading: true });
    try {
      const tenantOptions = this.data.tenantOptions.length
        ? this.data.tenantOptions
        : await this.loadTenantOptions();
      const tenants = Array.isArray(tenantOptions) ? tenantOptions : [];
      const superAdminRes = await resources.listUserRoles({
        role: ROLE_SUPER_ADMIN,
        limit: 1,
      });
      const superAdminTotal =
        typeof superAdminRes.total === "number"
          ? superAdminRes.total
          : Array.isArray(superAdminRes.list)
          ? superAdminRes.list.length
          : 0;
      const speciesIdSet = new Set();
      const sampleTenants = tenants.slice(0, 10);
      for (const tenant of sampleTenants) {
        const tenantId = tenant && (tenant._id || tenant.id);
        if (!tenantId) continue;
        try {
          const tree = await resources.getResourceTree({
            tenantId,
            forceRefresh: false,
          });
          (tree.species || []).forEach((item) => {
            const specId = item.id || item._id || item.code || "";
            if (specId) speciesIdSet.add(specId);
          });
        } catch (err) {
          console.warn("load tenant species failed", err);
        }
      }
      if (!speciesIdSet.size) {
        try {
          const fallback = await resources.getResourceTree({
            tenantId: "",
            forceRefresh: false,
          });
          (fallback.species || []).forEach((item) => {
            const specId = item.id || item._id || item.code || "";
            if (specId) speciesIdSet.add(specId);
          });
        } catch (err) {
          console.warn("load fallback species failed", err);
        }
      }
      this.setData({
        superAdminStats: {
          tenants: tenants.length,
          superAdmins: superAdminTotal,
          species: speciesIdSet.size,
        },
      });
    } catch (err) {
      console.warn("load super admin stats failed", err);
      wx.showToast({ title: "统计加载失败", icon: "none" });
      this.setData({
        superAdminStats: {
          tenants: 0,
          superAdmins: 0,
          species: 0,
        },
      });
    } finally {
      this.setData({ superAdminDashboardLoading: false });
    }
  },
  async loadSuperAdminList() {
    this.setData({ superAdminModalLoading: true });
    try {
      const res = await resources.listUserRoles({
        role: ROLE_SUPER_ADMIN,
        limit: 50,
        offset: 0,
      });
      const listRaw = Array.isArray(res.list) ? res.list : [];
      const decorated = listRaw
        .map((item) => this.decorateRoleRecord(item))
        .filter(Boolean);
      this.setData({ superAdminList: decorated });
    } catch (err) {
      console.warn("load super admin list failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "加载失败"),
        icon: "none",
      });
    } finally {
      this.setData({ superAdminModalLoading: false });
    }
  },
  openTenantDirectory() {
    wx.setNavigationBarTitle({ title: "授权企业管理" });
    const fallbackList = normalizeTenantRecords(this.data.tenantOptions || []);
    if (fallbackList.length) {
      this.setData({ tenantDirectoryList: fallbackList });
    }
    this.setData({ currentView: "tenant-directory", loading: false });
    this.loadTenantDirectory({ forceRefresh: true });
  },
  async loadTenantDirectory(options = {}) {
    const forceRefresh =
      options && typeof options.forceRefresh === "boolean"
        ? options.forceRefresh
        : false;
    this.setData({ tenantDirectoryLoading: true });
    try {
      const res = await resources.listTenants({
        refreshMetrics: forceRefresh,
      });
      const listRaw = normalizeTenantRecords(res && res.list ? res.list : []);
      const baseList = listRaw.length
        ? listRaw
        : normalizeTenantRecords(this.data.tenantOptions || []);
      this.setData({ tenantDirectoryList: baseList });
      if (this.data.currentTenantId) {
        const meta = baseList.find(
          (item) => item && item.id === this.data.currentTenantId
        );
        if (meta) {
          this.setData({ tenantDisabled: !!meta.disabled });
        }
      }
    } catch (err) {
      console.warn("load tenant directory failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "授权企业加载失败"),
        icon: "none",
      });
      const fallbackRaw = normalizeTenantRecords(
        this.data.tenantOptions || []
      );
      if (fallbackRaw.length) {
        this.setData({ tenantDirectoryList: fallbackRaw });
        if (this.data.currentTenantId) {
          const fallbackMeta = fallbackRaw.find(
            (item) => item && item.id === this.data.currentTenantId
          );
          if (fallbackMeta) {
            this.setData({ tenantDisabled: !!fallbackMeta.disabled });
          }
        }
      }
    } finally {
      this.setData({ tenantDirectoryLoading: false });
    }
  },
  openTenantModal(mode = "create", tenant = null) {
    const form = tenant
      ? {
          id: tenant.id || tenant._id || "",
          name: tenant.name || "",
          description: tenant.description || "",
          disabled: !!tenant.disabled,
        }
      : { id: "", name: "", description: "", disabled: false };
    this.setData({
      tenantModalVisible: true,
      tenantModalMode: mode,
      tenantForm: form,
    });
  },
  onTenantModalClose() {
    this.setData({
      tenantModalVisible: false,
      tenantModalMode: "create",
      tenantForm: { id: "", name: "", description: "", disabled: false },
    });
  },
  onTenantDirectoryAdd() {
    this.openTenantModal("create");
  },
  onTenantDirectoryEdit(e) {
    const { id } = e.detail || {};
    if (!id) return;
    const list = this.data.tenantDirectoryList || [];
    const target = list.find(
      (item) => item && (item.id === id || item._id === id)
    );
    if (!target) {
      wx.showToast({ title: "未找到授权企业", icon: "none" });
      return;
    }
    this.openTenantModal("edit", target);
  },
  async onTenantDirectoryEnter(e) {
    const { id } = e.detail || {};
    if (!id) return;
    const list = this.data.tenantDirectoryList || [];
    const target = list.find(
      (item) => item && (item.id === id || item._id === id)
    );
    if (target && target.disabled) {
      wx.showToast({ title: "该授权企业已禁用，请先启用", icon: "none" });
      return;
    }
    const tenantName = target ? target.name || "" : this.resolveTenantName(id) || "";
    this.setData({
      currentTenantId: id,
      currentTenantName: tenantName,
      tenantDisabled: target ? !!target.disabled : false,
    });
    const roleCode = this.data.roleInfo ? this.data.roleInfo.role : ROLE_STAFF;
    if (
      ![ROLE_SUPER_ADMIN, ROLE_TENANT_ADMIN, ROLE_MANAGER].includes(roleCode)
    ) {
      wx.showToast({ title: "暂无权限", icon: "none" });
      return;
    }
    this.openCompanyConsole(id, tenantName);
  },
  async onTenantDirectoryToggle(e) {
    const { id, disabled } = e.detail || {};
    if (!id) return;
    const list = this.data.tenantDirectoryList || [];
    const index = list.findIndex(
      (item) => item && (item.id === id || item._id === id)
    );
    if (index < 0) return;
    const original = list[index];
    if (!!original.disabled === !!disabled) return;
    const updated = list.map((item, idx) =>
      idx === index ? { ...item, disabled: !!disabled } : item
    );
    this.setData({ tenantDirectoryList: updated });
    try {
      await resources.saveTenant({
        id,
        name: original.name || "",
        description: original.description || "",
        disabled: !!disabled,
      });
      wx.showToast({ title: disabled ? "已禁用" : "已启用", icon: "success" });
      await this.loadTenantOptions();
      await this.loadSuperAdminStats();
      await this.loadTenantDirectory();
    } catch (err) {
      console.error("toggle tenant failed", err);
      this.setData({ tenantDirectoryList: list });
      wx.showToast({
        title: resolveErrorMessage(err, "操作失败"),
        icon: "none",
      });
    }
  },
  onTenantDirectorySetAdmin(e) {
    const { id, name } = e.detail || {};
    if (!id) return;
    wx.navigateTo({
      url: `/pages/admin/tenant/set-admin/index?tenantId=${encodeURIComponent(
        id
      )}&tenantName=${encodeURIComponent(name || "")}`,
    });
  },
  onTenantStatusChange(e) {
    const detail = e.detail;
    const checked =
      typeof detail === "boolean"
        ? detail
        : detail && typeof detail.value === "boolean"
        ? detail.value
        : !!detail;
    this.setData({ "tenantForm.disabled": !checked });
  },
  async ensureTenantContextForSuperAdmin(forceRefresh = false) {
    let tenantId = this.data.currentTenantId;
    let tenantName = this.data.currentTenantName;
    const options = this.data.tenantOptions.length
      ? this.data.tenantOptions
      : await this.loadTenantOptions();
    if (!tenantId && options.length) {
      tenantId = options[0].id;
      tenantName = options[0].name;
    }
    if (!tenantId) {
      wx.showToast({ title: "请先创建授权企业", icon: "none" });
      return;
    }
    this.setData({
      currentTenantId: tenantId,
      currentTenantName:
        tenantName || this.resolveTenantName(tenantId) || tenantId,
      currentView: "tenant-workspace",
    });
    await this.loadResourcesForTenant(tenantId, forceRefresh);
  },
  onBackToSuperAdmin() {
    this.setData({ currentView: "super-admin", loading: true });
    this.initSuperAdminView().catch((err) => {
      console.warn("init super admin view failed", err);
      this.setData({ loading: false });
    });
  },
  onSuperAdminDashboardAction(e) {
    const { type } = e.detail || {};
    if (!type) return;
    if (type === "super-admin") {
      this.openSuperAdminManagement();
      return;
    }
    if (type === "tenant") {
      wx.navigateTo({ url: "/pages/admin/tenant/directory-entry/index" });
      return;
    }
    if (type === "species") {
      wx.navigateTo({ url: "/pages/admin/species-template/index" });
      return;
    }
    if (type === "audit") {
      wx.navigateTo({ url: "/pages/admin/logs/index" });
      return;
    }
  },
  ensureTenantContext(message = "请先选择授权企业") {
    const tenantId = this.data.currentTenantId || "";
    if (!tenantId) {
      wx.showToast({ title: message, icon: "none" });
      return null;
    }
    return tenantId;
  },
  onNavigateGroupList() {
    const tenantId = this.ensureTenantContext();
    if (!tenantId) return;
    const url = `/pages/admin/tenant/groups/index?tenantId=${encodeURIComponent(
      tenantId
    )}&tenantName=${encodeURIComponent(
      this.data.currentTenantName || ""
    )}&disabled=${this.data.tenantDisabled}`;
    wx.navigateTo({ url });
  },
  onNavigateUnitList() {
    const tenantId = this.ensureTenantContext();
    if (!tenantId) return;
    const url = `/pages/admin/tenant/units/index?tenantId=${encodeURIComponent(
      tenantId
    )}&tenantName=${encodeURIComponent(
      this.data.currentTenantName || ""
    )}&disabled=${this.data.tenantDisabled}`;
    wx.navigateTo({ url });
  },
  onNavigateBulkConfig() {
    const tenantId = this.ensureTenantContext();
    if (!tenantId) return;
    const url = `/pages/admin/tenant/group-unit/index?tenantId=${encodeURIComponent(
      tenantId
    )}&tenantName=${encodeURIComponent(
      this.data.currentTenantName || ""
    )}&disabled=${this.data.tenantDisabled}`;
    wx.navigateTo({ url });
  },
  onNavigateCompanyConsole() {
    const tenantId = this.ensureTenantContext();
    if (!tenantId) return;
    const tenantName = this.data.currentTenantName || "";
    const role = this.data.roleInfo || {};
    const roleCode = role.role || ROLE_STAFF;
    if (
      ![ROLE_SUPER_ADMIN, ROLE_TENANT_ADMIN, ROLE_MANAGER].includes(roleCode)
    ) {
      wx.showToast({ title: "暂无权限", icon: "none" });
      return;
    }
    this.openCompanyConsole(tenantId, tenantName);
  },
  openCompanyConsole(tenantId, tenantName = "") {
    if (!tenantId) return;
    const role = this.data.roleInfo || {};
    const roleCode = role.role || ROLE_STAFF;
    const query = [];
    if (roleCode) query.push(`role=${encodeURIComponent(roleCode)}`);
    query.push(`tenantId=${encodeURIComponent(tenantId)}`);
    if (tenantName) query.push(`tenantName=${encodeURIComponent(tenantName)}`);
    this._pendingTenantDirectoryRefresh = true;
    wx.navigateTo({
      url: `/pages/company/index?${query.join("&")}`,
    });
  },
  redirectToCompanyForRole(role) {
    const roleCode = role && role.role ? role.role : ROLE_STAFF;
    if (!["tenant_admin", "manager"].includes(roleCode)) {
      wx.showToast({ title: "暂无访问权限", icon: "none" });
      setTimeout(() => {
        wx.switchTab({ url: "/pages/user/index" });
      }, 500);
      return;
    }
    const tenantId = role.tenantId || "";
    if (!tenantId) {
      wx.showToast({ title: "尚未绑定授权企业", icon: "none" });
      setTimeout(() => {
        wx.switchTab({ url: "/pages/user/index" });
      }, 500);
      return;
    }
    const params = [
      `role=${encodeURIComponent(roleCode)}`,
      `tenantId=${encodeURIComponent(tenantId)}`,
    ];
    if (role.tenantName) {
      params.push(`tenantName=${encodeURIComponent(role.tenantName)}`);
    }
    wx.redirectTo({
      url: `/pages/company/index?${params.join("&")}`,
    });
  },
  onNavigateAuditLogs() {
    if (!this.data.isSuperAdmin) {
      wx.showToast({ title: "仅超级管理员可查看", icon: "none" });
      return;
    }
    wx.navigateTo({ url: "/pages/admin/logs/index" });
  },
  openSuperAdminManagement() {
    this.setData({
      superAdminModalVisible: true,
      superAdminSearchKeyword: "",
      superAdminSearchResults: [],
    });
    this.loadSuperAdminList();
  },
  onSuperAdminManagementClose() {
    this.setData({
      superAdminModalVisible: false,
      superAdminSearchKeyword: "",
      superAdminSearchResults: [],
    });
  },
  onSuperAdminSearchInput(e) {
    const value =
      e.detail && e.detail.value !== undefined
        ? e.detail.value
        : e.detail || "";
    this.setData({ superAdminSearchKeyword: value });
    if (!value || !value.trim()) {
      this.setData({ superAdminSearchResults: [] });
    }
  },
  async onSuperAdminSearch() {
    const keyword = (this.data.superAdminSearchKeyword || "").trim();
    if (!keyword) {
      wx.showToast({ title: "请输入搜索关键词", icon: "none" });
      return;
    }
    try {
      this.setData({ superAdminModalLoading: true });
      const res = await resources.searchUsers({ keyword });
      const list = Array.isArray(res.list) ? res.list : [];
      const existingSet = new Set(
        (this.data.superAdminList || []).map((item) => item.openid)
      );
      const filtered = list.filter(
        (item) => item && item.openid && !existingSet.has(item.openid)
      );
      this.setData({ superAdminSearchResults: filtered });
    } catch (err) {
      console.warn("search users failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "搜索失败"),
        icon: "none",
      });
    } finally {
      this.setData({ superAdminModalLoading: false });
    }
  },
  async onSuperAdminAdd(e) {
    const { openid, nickname } = e.detail || {};
    if (!openid) return;
    const list = this.data.superAdminList || [];
    if (list.some((item) => item.openid === openid)) {
      wx.showToast({ title: "该用户已是超级管理员", icon: "none" });
      return;
    }
    const confirm = await new Promise((resolve) => {
      wx.showModal({
        title: "确认添加",
        content: "确认将该用户设置为超级管理员吗？",
        success: (res) => resolve(res.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirm) return;
    try {
      this.setData({ superAdminModalLoading: true });
      await resources.saveUserRole({
        openid,
        role: ROLE_SUPER_ADMIN,
        nickname: nickname || "",
      });
      wx.showToast({ title: "添加成功", icon: "success" });
      await this.loadSuperAdminList();
      await this.loadSuperAdminStats();
      this.setData({
        superAdminSearchResults: (
          this.data.superAdminSearchResults || []
        ).filter((item) => item.openid !== openid),
      });
    } catch (err) {
      console.error("add super admin failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "操作失败"),
        icon: "none",
      });
    } finally {
      this.setData({ superAdminModalLoading: false });
    }
  },
  async onSuperAdminRemove(e) {
    const { openid } = e.detail || {};
    if (!openid) return;
    const list = this.data.superAdminList || [];
    const remaining = list.filter(
      (item) => item && item.openid && item.openid !== openid
    );
    if (!remaining.length) {
      wx.showToast({ title: "至少保留一名超级管理员", icon: "none" });
      return;
    }
    const confirm = await new Promise((resolve) => {
      wx.showModal({
        title: "确认移除",
        content: "移除后该用户将恢复为普通员工，确定继续吗？",
        confirmText: "移除",
        success: (res) => resolve(res.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirm) return;
    try {
      this.setData({ superAdminModalLoading: true });
      await resources.removeUserRole(openid, {});
      wx.showToast({ title: "已移除", icon: "success" });
      await this.loadSuperAdminList();
      await this.loadSuperAdminStats();
    } catch (err) {
      console.error("remove super admin failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "操作失败"),
        icon: "none",
      });
    } finally {
      this.setData({ superAdminModalLoading: false });
    }
  },
  async loadResourcesForTenant(tenantId, forceRefresh = false) {
    if (!tenantId) {
      wx.setNavigationBarTitle({ title: "公司管理" });
      const emptyTree = { species: [], groups: [], units: [], fallback: true };
      const emptyGrouped = this.buildRoleGrouped([]);
      this.setData(
        {
          tree: emptyTree,
          speciesOptions: [],
          groupOptions: [],
          availableUnitGroups: [],
          groupSpeciesIndex: -1,
          unitSpeciesIndex: -1,
          unitGroupIndex: -1,
          roleAvailableUnits: [],
          roleList: [],
          roleListGrouped: emptyGrouped,
          tenantDisabled: false,
          workspaceOverview: { species: [], groups: [], units: [] },
          activeWorkspaceTab: "overview",
          loading: false,
        },
        () => {
          this.updateRoleTabViews(null, emptyGrouped);
        }
      );
      this.updateTenantWorkspaceStats();
      this.initializeBulkConfig(emptyTree, []);
      await this.loadUserRoles(true);
      this.onRoleReset();
      return;
    }
    const prevTenantId = this.data.currentTenantId || "";
    const tenantMetaSnapshot = this.resolveTenantMeta(tenantId);
    const expectedResourceVersion = tenantMetaSnapshot && Number.isFinite(tenantMetaSnapshot.resourceVersion)
      ? tenantMetaSnapshot.resourceVersion
      : null;
    this.setData({ loading: true });
    try {
      const tree = await resources.getResourceTree({
        tenantId,
        forceRefresh,
        expectedVersion: expectedResourceVersion,
      });
      const speciesOptions = Array.isArray(tree.species)
        ? tree.species.slice()
        : [];
      const groupOptions = (tree.groups || []).slice().sort((a, b) => {
        const ao = resolveGroupOrder(a, 0);
        const bo = resolveGroupOrder(b, 0);
        if (ao && bo) return ao - bo;
        if (ao) return -1;
        if (bo) return 1;
        return 0;
      });
      const { groupForm, unitForm } = this.data;
      const groupSpeciesIndex = groupForm.speciesId
        ? speciesOptions.findIndex((item) => item.id === groupForm.speciesId)
        : -1;
      const unitSpeciesIndex = unitForm.speciesId
        ? speciesOptions.findIndex((item) => item.id === unitForm.speciesId)
        : -1;
      const availableUnitGroups = unitForm.speciesId
        ? groupOptions.filter((item) => item.speciesId === unitForm.speciesId)
        : [];
      const unitGroupIndex = unitForm.groupId
        ? availableUnitGroups.findIndex((item) => item.id === unitForm.groupId)
        : -1;
      const roleAvailableUnits = this.computeRoleAvailableUnits(
        this.data.roleForm.assignedGroupIds,
        tree
      );
      const tenantMeta = this.resolveTenantMeta(tenantId);
      const tenantName = tenantMeta
        ? tenantMeta.name || tenantMeta.id || tenantId
        : this.resolveTenantName(tenantId) || tenantId;
      const tenantDisabled = tenantMeta ? !!tenantMeta.disabled : false;
      const overview = this.buildWorkspaceOverview(tree);
      const shouldResetTab =
        prevTenantId !== tenantId ||
        this.pendingInitialView === "tenant-workspace";
      let nextDirectoryList = null;
      if (Number.isFinite(tree.resourceVersion)) {
        const currentList = this.data.tenantDirectoryList || [];
        if (currentList.some((item) => item && item.id === tenantId)) {
          nextDirectoryList = currentList.map((item) => {
            if (!item || item.id !== tenantId) return item;
            const nextMeta = {
              ...(item.meta || {}),
              resourceVersion: tree.resourceVersion,
            };
            return {
              ...item,
              resourceVersion: tree.resourceVersion,
              meta: nextMeta,
            };
          });
        }
      }
      const nextState = {
        tree,
        speciesOptions,
        groupOptions,
        availableUnitGroups,
        groupSpeciesIndex,
        unitSpeciesIndex,
        unitGroupIndex,
        roleAvailableUnits,
        currentTenantId: tenantId,
        currentTenantName: tenantName,
        tenantDisabled,
        workspaceOverview: overview,
        activeWorkspaceTab: shouldResetTab
          ? "overview"
          : this.data.activeWorkspaceTab,
        loading: false,
      };
      if (nextDirectoryList) {
        nextState.tenantDirectoryList = nextDirectoryList;
      }
      this.setData(nextState);
      wx.setNavigationBarTitle({
        title: tenantName ? `${tenantName} - 公司管理` : "公司管理",
      });
      this.initializeBulkConfig(tree, speciesOptions);
      await this.loadUserRoles(true);
      this.onRoleReset();
      this.updateTenantWorkspaceStats();
    } catch (err) {
      console.error("load tenant resources failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "授权企业数据加载失败"),
        icon: "none",
      });
      this.setData({ loading: false });
    } finally {
      this.pendingInitialView = "";
      this.pendingInitialTenantId = "";
      this.pendingInitialTenantName = "";
    }
  },
  buildWorkspaceOverview(tree = {}) {
    const species = Array.isArray(tree.species) ? tree.species : [];
    const groups = Array.isArray(tree.groups) ? tree.groups : [];
    const units = Array.isArray(tree.units) ? tree.units : [];
    const groupNameMap = new Map();
    groups.forEach((group) => {
      if (!group) return;
      const id = group.id || group._id || "";
      if (!id) return;
      groupNameMap.set(id, group.name || id);
    });
    const speciesOverview = species.slice(0, 6).map((item) => {
      const id = item && (item.id || item._id || "");
      const name = item && (item.name || id);
      const groupCount = groups.filter(
        (group) => group && group.speciesId === id
      ).length;
      const unitCount = units.filter(
        (unit) => unit && unit.speciesId === id
      ).length;
      return { id, name, groupCount, unitCount };
    });
    const groupOverview = groups.slice(0, 6).map((item) => {
      const id = item && (item.id || item._id || "");
      const name = item && (item.name || id);
      const unitCount = units.filter(
        (unit) => unit && unit.groupId === id
      ).length;
      return { id, name, unitCount };
    });
    const unitOverview = units.slice(0, 6).map((item) => ({
      id: item && (item.id || item._id || ""),
      name: item && (item.name || item.code || item.id || ""),
      groupName:
        item && item.groupId ? groupNameMap.get(item.groupId) || "" : "",
    }));
    return {
      species: speciesOverview,
      groups: groupOverview,
      units: unitOverview,
    };
  },
  updateTenantWorkspaceStats() {
    const grouped = this.data.roleListGrouped || {};
    const managers = Array.isArray(grouped[ROLE_MANAGER])
      ? grouped[ROLE_MANAGER].length
      : 0;
    const staffList = Array.isArray(grouped[ROLE_STAFF])
      ? grouped[ROLE_STAFF]
      : [];
    const staff = staffList.length;
    const unassigned = staffList.filter((item) => {
      if (!item) return false;
      const groups = Array.isArray(item.assignedGroupIds)
        ? item.assignedGroupIds
        : [];
      const units = Array.isArray(item.assignedUnitIds)
        ? item.assignedUnitIds
        : [];
      return !groups.length && !units.length;
    }).length;
    const tree = this.data.tree || {};
    const groups = Array.isArray(tree.groups) ? tree.groups.length : 0;
    const units = Array.isArray(tree.units) ? tree.units.length : 0;
    this.setData({
      tenantWorkspaceStats: {
        managers,
        staff,
        groups,
        units,
        unassigned,
      },
    });
  },
  onWorkspaceTabChange(e) {
    const key = e && e.detail ? e.detail.key || e.detail.name : "";
    if (!key) return;
    this.setData({ activeWorkspaceTab: key });
  },
  onWorkspaceBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack({ delta: 1 });
    } else {
      this.setData({ currentView: "super-admin" });
      this.initSuperAdminView();
    }
  },
  computeRoleAvailableUnits(groupIds = [], tree = null) {
    const sourceTree = tree || this.data.tree || {};
    const units = Array.isArray(sourceTree.units)
      ? sourceTree.units.slice()
      : [];
    const sortedUnits = units
      .map((item) => ({
        ...item,
        __order: resolveUnitOrder(item, 0) || 0,
      }))
      .sort((a, b) => {
        if (a.__order && b.__order) return a.__order - b.__order;
        if (a.__order) return -1;
        if (b.__order) return 1;
        return 0;
      });
    const normalizedUnits = sortedUnits.map((item) => {
      if (!item) return item;
      const { __order, ...rest } = item;
      if (rest.id) return rest;
      return { ...rest, id: rest._id || rest.id || "" };
    });
    const groups = Array.isArray(groupIds) ? groupIds.filter(Boolean) : [];
    if (!groups.length) return normalizedUnits;
    return normalizedUnits.filter(
      (item) => item && groups.includes(item.groupId)
    );
  },
  mapGroupName(id) {
    if (!id) return "";
    const tree = this.data.tree || {};
    const list = Array.isArray(tree.groups) ? tree.groups : [];
    const match = list.find(
      (item) => item && (item.id === id || item._id === id)
    );
    return match ? match.name || id : id;
  },
  mapUnitName(id) {
    if (!id) return "";
    const tree = this.data.tree || {};
    const list = Array.isArray(tree.units) ? tree.units : [];
    const match = list.find(
      (item) => item && (item.id === id || item._id === id)
    );
    return match ? match.name || match.code || id : id;
  },
  decorateRoleRecord(item) {
    if (!item) return null;
    const openid = item.openid || item._id || "";
    const groupIds = Array.isArray(item.assignedGroupIds)
      ? item.assignedGroupIds
      : [];
    const unitIds = Array.isArray(item.assignedUnitIds)
      ? item.assignedUnitIds
      : [];
    const nickname =
      item.nicknameSnapshot ||
      (item.user && (item.user.nickname || item.user.nickName)) ||
      "";
    const phone = item.user && item.user.phone ? item.user.phone : "";
    const displayOpenid =
      openid && openid.length > 12
        ? `${openid.slice(0, 6)}...${openid.slice(-4)}`
        : openid;
    const displayName = nickname || phone || displayOpenid || "未命名员工";
    let role = item.role || ROLE_STAFF;
    if (role === "admin") role = ROLE_TENANT_ADMIN;
    const isStaff = role === ROLE_STAFF;
    const roleLabel = this.getRoleLabel(role);
    const tenantName = this.resolveTenantName(item.tenantId || "");
    const groupLabels = (() => {
      if (!isStaff) return "全部管理组";
      if (!groupIds.length && !unitIds.length) return "未分配";
      if (groupIds.length)
        return groupIds.map((id) => this.mapGroupName(id)).join("、");
      return "—";
    })();
    const unitLabels = (() => {
      if (!isStaff) return "全部单元";
      if (!groupIds.length && !unitIds.length) return "未分配";
      if (unitIds.length)
        return unitIds.map((id) => this.mapUnitName(id)).join("、");
      if (groupIds.length) return "已选管理组内全部单元";
      return "未分配";
    })();
    return {
      ...item,
      displayName,
      role,
      roleLabel,
      tenantName,
      groupLabels,
      unitLabels,
    };
  },
  updateRoleAvailableUnits(groupIds = null) {
    const groups = Array.isArray(groupIds)
      ? groupIds
      : this.data.roleForm.assignedGroupIds;
    const nextUnits = this.computeRoleAvailableUnits(groups);
    const availableIds = nextUnits
      .map((item) => (item ? item.id || item._id || "" : ""))
      .filter(Boolean);
    let assignedUnitIds = this.data.roleForm.assignedUnitIds || [];
    if (availableIds.length) {
      assignedUnitIds = assignedUnitIds.filter((id) =>
        availableIds.includes(id)
      );
    } else {
      assignedUnitIds = [];
    }
    this.setData(
      {
        roleAvailableUnits: nextUnits,
        "roleForm.assignedUnitIds": assignedUnitIds,
      },
      () => {
        this.updateRoleSelectAllFlags();
      }
    );
  },
  updateRoleSelectAllFlags() {
    if (this.data.roleForm.role !== ROLE_STAFF) {
      if (this.data.roleGroupSelectAll || this.data.roleUnitSelectAll) {
        this.setData({
          roleGroupSelectAll: false,
          roleUnitSelectAll: false,
        });
      }
      return;
    }
    const groupIdsAll = (this.data.groupOptions || [])
      .map((item) => (item ? item.id || item._id || "" : ""))
      .filter(Boolean);
    const assignedGroupIds = this.data.roleForm.assignedGroupIds || [];
    const nextGroupSelectAll =
      groupIdsAll.length > 0 &&
      groupIdsAll.every((id) => assignedGroupIds.includes(id));

    const unitIdsAll = (this.data.roleAvailableUnits || [])
      .map((item) => (item ? item.id || item._id || "" : ""))
      .filter(Boolean);
    const assignedUnitIds = this.data.roleForm.assignedUnitIds || [];
    const nextUnitSelectAll =
      unitIdsAll.length > 0 &&
      unitIdsAll.every((id) => assignedUnitIds.includes(id));

    const updates = {};
    if (this.data.roleGroupSelectAll !== nextGroupSelectAll) {
      updates.roleGroupSelectAll = nextGroupSelectAll;
    }
    if (this.data.roleUnitSelectAll !== nextUnitSelectAll) {
      updates.roleUnitSelectAll = nextUnitSelectAll;
    }
    if (Object.keys(updates).length) {
      this.setData(updates);
    }
  },
  onRoleGroupSelectAllToggle(e) {
    if (this.data.roleForm.role !== ROLE_STAFF) return;
    if (this.data.tenantDisabled) return;
    const value = this.getEventValue(e);
    const checked = !!value;
    const allIds = (this.data.groupOptions || [])
      .map((item) => (item ? item.id || item._id || "" : ""))
      .filter(Boolean);
    const nextIds = checked && allIds.length ? allIds : [];
    this.setData(
      {
        roleGroupSelectAll: checked && allIds.length > 0,
        "roleForm.assignedGroupIds": nextIds,
      },
      () => {
        this.updateRoleAvailableUnits(nextIds);
      }
    );
  },
  onRoleUnitSelectAllToggle(e) {
    if (this.data.roleForm.role !== ROLE_STAFF) return;
    if (this.data.tenantDisabled) return;
    const value = this.getEventValue(e);
    const checked = !!value;
    const allIds = (this.data.roleAvailableUnits || [])
      .map((item) => (item ? item.id || item._id || "" : ""))
      .filter(Boolean);
    const nextIds = checked && allIds.length ? allIds : [];
    this.setData(
      {
        roleUnitSelectAll: checked && allIds.length > 0,
        "roleForm.assignedUnitIds": nextIds,
      },
      () => {
        this.updateRoleSelectAllFlags();
      }
    );
  },
  generateBulkGroupList(tree, speciesId, count) {
    if (!speciesId || !count) return [];
    const groups = (tree.groups || []).filter(
      (item) => item && item.speciesId === speciesId
    );
    const records = groups
      .map((item, idx) => ({
        doc: item,
        order: resolveGroupOrder(item, idx + 1) || idx + 1,
      }))
      .sort((a, b) => a.order - b.order);
    const orderMap = {};
    records.forEach((record) => {
      const id = record.doc && (record.doc.id || record.doc._id || "");
      if (!orderMap[record.order]) {
        orderMap[record.order] = {
          id,
          name:
            record.doc && record.doc.name
              ? record.doc.name
              : defaultGroupName(record.order),
        };
      }
    });
    const list = [];
    for (let i = 1; i <= count; i += 1) {
      const matched = orderMap[i] || null;
      list.push({
        index: i,
        id: matched ? matched.id : "",
        name: matched ? matched.name : defaultGroupName(i),
      });
    }
    return list;
  },
  generateBulkUnitList(tree, speciesId, count) {
    if (!speciesId || !count) return [];
    const units = (tree.units || []).filter(
      (item) => item && item.speciesId === speciesId
    );
    const records = units
      .map((item, idx) => ({
        doc: item,
        order: resolveUnitOrder(item, idx + 1) || idx + 1,
      }))
      .sort((a, b) => a.order - b.order);
    const orderMap = {};
    records.forEach((record) => {
      const id = record.doc && (record.doc.id || record.doc._id || "");
      if (!orderMap[record.order]) {
        orderMap[record.order] = {
          id,
          name:
            record.doc && record.doc.name
              ? record.doc.name
              : defaultUnitName(record.order),
          groupId: record.doc && record.doc.groupId ? record.doc.groupId : "",
        };
      }
    });
    const list = [];
    for (let i = 1; i <= count; i += 1) {
      const matched = orderMap[i] || null;
      list.push({
        index: i,
        id: matched ? matched.id : "",
        name: matched ? matched.name : defaultUnitName(i),
        groupId: matched ? matched.groupId : "",
      });
    }
    return list;
  },
  buildBulkConfigState(tree, speciesId) {
    if (!speciesId) {
      return {
        speciesId: "",
        groupCount: 0,
        unitCount: 0,
        groupCountInput: "",
        unitCountInput: "",
        assignments: {},
        groupList: [],
        unitOptions: [],
      };
    }
    const groups = (tree.groups || []).filter(
      (item) => item && item.speciesId === speciesId
    );
    const units = (tree.units || []).filter(
      (item) => item && item.speciesId === speciesId
    );
    const groupRecords = groups
      .map((item, idx) => resolveGroupOrder(item, idx + 1) || idx + 1)
      .filter((num) => Number.isFinite(num) && num > 0);
    const unitRecords = units
      .map((item, idx) => resolveUnitOrder(item, idx + 1) || idx + 1)
      .filter((num) => Number.isFinite(num) && num > 0);
    const groupCount = groupRecords.length
      ? Math.max(groupRecords.length, Math.max(...groupRecords))
      : groups.length;
    const unitCount = unitRecords.length
      ? Math.max(unitRecords.length, Math.max(...unitRecords))
      : units.length;
    const targetGroupCount = groupCount || groups.length || 0;
    const targetUnitCount = unitCount || units.length || 0;

    const groupList = targetGroupCount
      ? this.generateBulkGroupList(tree, speciesId, targetGroupCount)
      : [];
    const unitOptions = targetUnitCount
      ? this.generateBulkUnitList(tree, speciesId, targetUnitCount)
      : [];
    const groupIdToIndex = {};
    groupList.forEach((item) => {
      if (item && item.id) {
        groupIdToIndex[item.id] = item.index;
      }
    });
    const assignments = {};
    unitOptions.forEach((item) => {
      if (!item || !item.groupId) return;
      const groupIndex = groupIdToIndex[item.groupId];
      if (!groupIndex) return;
      const key = String(groupIndex);
      if (!assignments[key]) assignments[key] = [];
      assignments[key].push(String(item.index));
    });
    Object.keys(assignments).forEach((key) => {
      assignments[key] = Array.from(
        new Set(assignments[key].sort((a, b) => Number(a) - Number(b)))
      );
    });
    return {
      speciesId,
      groupCount: groupList.length,
      unitCount: unitOptions.length,
      groupCountInput: groupList.length ? String(groupList.length) : "0",
      unitCountInput: unitOptions.length ? String(unitOptions.length) : "0",
      assignments,
      groupList,
      unitOptions,
    };
  },
  initializeBulkConfig(tree, speciesOptions) {
    const currentSpeciesId = this.data.bulkConfig.speciesId;
    const firstSpeciesId =
      speciesOptions && speciesOptions.length
        ? speciesOptions[0].id || speciesOptions[0]._id
        : "";
    const speciesId = currentSpeciesId || firstSpeciesId || "";
    if (!speciesId) {
      this.setData({
        bulkSpeciesIndex: -1,
        bulkConfig: {
          speciesId: "",
          groupCount: 0,
          unitCount: 0,
          groupCountInput: "",
          unitCountInput: "",
          assignments: {},
          groupList: [],
          unitOptions: [],
        },
      });
      return;
    }
    let speciesIndex = speciesOptions
      ? speciesOptions.findIndex((item) => (item.id || item._id) === speciesId)
      : -1;
    if (speciesIndex < 0 && speciesOptions && speciesOptions.length) {
      speciesIndex = 0;
    }
    const bulkState = this.buildBulkConfigState(tree, speciesId);
    this.setData({
      bulkSpeciesIndex: speciesIndex >= 0 ? speciesIndex : 0,
      bulkConfig: bulkState,
    });
  },
  normalizeBulkAssignments(assignments, groupCount, unitCount) {
    if (!assignments || typeof assignments !== "object") return {};
    const normalized = {};
    Object.keys(assignments).forEach((key) => {
      const groupIndex = Number(key);
      if (!Number.isFinite(groupIndex) || groupIndex <= 0) return;
      if (groupCount && groupIndex > groupCount) return;
      const list = Array.isArray(assignments[key]) ? assignments[key] : [];
      const cleaned = list
        .map((item) => {
          const num = Number(item);
          if (!Number.isFinite(num) || num <= 0) return null;
          if (unitCount && unitCount > 0 && num > unitCount) return null;
          return String(num);
        })
        .filter(Boolean);
      if (cleaned.length) {
        normalized[String(groupIndex)] = Array.from(new Set(cleaned));
      }
    });
    return normalized;
  },
  redistributeAssignments(assignments, changedIndex) {
    if (!assignments || typeof assignments !== "object") return {};
    const result = {};
    const changedKey = String(changedIndex);
    const changedList = assignments[changedKey]
      ? assignments[changedKey].slice()
      : [];
    const changedSet = new Set(changedList);
    Object.keys(assignments).forEach((key) => {
      if (key === changedKey) {
        result[key] = changedList;
        return;
      }
      const filtered = (assignments[key] || []).filter(
        (item) => !changedSet.has(item)
      );
      if (filtered.length) {
        result[key] = filtered;
      }
    });
    return result;
  },
  onBulkSpeciesPick(e) {
    const index = Number(this.getEventValue(e));
    if (Number.isNaN(index)) return;
    const species = this.data.speciesOptions[index];
    if (!species) return;
    const speciesId = species.id || species._id;
    const bulkState = this.buildBulkConfigState(
      this.data.tree || {},
      speciesId
    );
    this.setData({
      bulkSpeciesIndex: index,
      bulkConfig: bulkState,
    });
  },
  onBulkGroupCountInput(e) {
    let value = this.getEventValue(e);
    if (typeof value !== "string") value = `${value || ""}`;
    value = value.trim();
    let count = 0;
    if (value) {
      const num = Number(value);
      count = Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
    }
    if (!value && count === 0) {
      value = "0";
    } else {
      value = String(count);
    }
    const speciesId =
      this.data.bulkConfig.speciesId ||
      (this.data.speciesOptions[this.data.bulkSpeciesIndex] &&
        (this.data.speciesOptions[this.data.bulkSpeciesIndex].id ||
          this.data.speciesOptions[this.data.bulkSpeciesIndex]._id)) ||
      "";
    const groupList = count
      ? this.generateBulkGroupList(this.data.tree || {}, speciesId, count)
      : [];
    const assignments = this.normalizeBulkAssignments(
      this.data.bulkConfig.assignments,
      count,
      this.data.bulkConfig.unitCount
    );
    this.setData({
      "bulkConfig.groupCountInput": value,
      "bulkConfig.groupCount": count,
      "bulkConfig.groupList": groupList,
      "bulkConfig.assignments": assignments,
      "bulkConfig.speciesId": speciesId,
    });
  },
  onBulkUnitCountInput(e) {
    let value = this.getEventValue(e);
    if (typeof value !== "string") value = `${value || ""}`;
    value = value.trim();
    let count = 0;
    if (value) {
      const num = Number(value);
      count = Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
    }
    if (!value && count === 0) {
      value = "0";
    } else {
      value = String(count);
    }
    const speciesId =
      this.data.bulkConfig.speciesId ||
      (this.data.speciesOptions[this.data.bulkSpeciesIndex] &&
        (this.data.speciesOptions[this.data.bulkSpeciesIndex].id ||
          this.data.speciesOptions[this.data.bulkSpeciesIndex]._id)) ||
      "";
    const unitOptions = count
      ? this.generateBulkUnitList(this.data.tree || {}, speciesId, count)
      : [];
    const assignments = this.normalizeBulkAssignments(
      this.data.bulkConfig.assignments,
      this.data.bulkConfig.groupCount,
      count
    );
    this.setData({
      "bulkConfig.unitCountInput": value,
      "bulkConfig.unitCount": count,
      "bulkConfig.unitOptions": unitOptions,
      "bulkConfig.assignments": assignments,
      "bulkConfig.speciesId": speciesId,
    });
  },
  async loadUserRoles(reset = false) {
    if (
      !this.data.isSuperAdmin &&
      !this.data.isTenantAdmin &&
      !this.data.isManager
    )
      return;
    if (this.data.roleListLoading) return;
    const keyword = (this.data.roleSearch || "").trim();
    const offset = reset ? 0 : this.data.roleListOffset;
    const params = { keyword, offset, limit: 20 };
    const currentTenantId = this.data.currentTenantId || "";
    if (this.data.isSuperAdmin) {
      if (currentTenantId && this.data.activeRoleTab !== ROLE_SUPER_ADMIN) {
        params.tenantId = currentTenantId;
      } else if (
        !currentTenantId &&
        this.data.activeRoleTab !== ROLE_SUPER_ADMIN
      ) {
        params.tenantId = "";
      } else if (this.data.activeRoleTab === ROLE_SUPER_ADMIN) {
        params.tenantId = "";
      }
    } else {
      params.tenantId = currentTenantId;
    }
    this.setData({ roleListLoading: true });
    try {
      const res = await resources.listUserRoles(params);
      const listRaw = res && Array.isArray(res.list) ? res.list : [];
      let decorated = listRaw
        .map((item) => this.decorateRoleRecord(item))
        .filter(Boolean);
      if (
        this.data.isSuperAdmin &&
        currentTenantId &&
        this.data.activeRoleTab !== ROLE_SUPER_ADMIN
      ) {
        try {
          const superRes = await resources.listUserRoles({
            keyword,
            offset: 0,
            limit: 50,
          });
          const superList =
            superRes && Array.isArray(superRes.list) ? superRes.list : [];
          const superDecorated = superList
            .map((item) => this.decorateRoleRecord(item))
            .filter(Boolean);
          const map = new Map();
          decorated.forEach((entry) => {
            if (!entry) return;
            map.set(entry.openid, entry);
          });
          superDecorated.forEach((entry) => {
            if (!entry) return;
            map.set(entry.openid, entry);
          });
          decorated = Array.from(map.values());
        } catch (extraErr) {
          console.warn("load super admin roles failed", extraErr);
        }
      }
      let roleList = reset ? decorated : this.data.roleList.concat(decorated);
      if (!reset) {
        const uniqMap = new Map();
        roleList.forEach((entry) => {
          if (!entry) return;
          uniqMap.set(entry.openid, entry);
        });
        roleList = Array.from(uniqMap.values());
      }
      const roleListGrouped = this.buildRoleGrouped(roleList);
      const nextOffset =
        res && typeof res.nextOffset === "number"
          ? res.nextOffset
          : offset + decorated.length;
      const hasMore = !!(res && res.hasMore);
      this.setData(
        {
          roleList,
          roleListOffset: nextOffset,
          roleListHasMore: hasMore,
          roleListGrouped,
        },
        () => {
          this.updateRoleTabViews(null, roleListGrouped);
        }
      );
      this.updateTenantWorkspaceStats();
    } catch (err) {
      console.error("load user roles failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "权限列表获取失败"),
        icon: "none",
      });
    } finally {
      this.setData({ roleListLoading: false });
    }
  },
  getEventValue(e) {
    if (!e) return "";
    if (e.detail && e.detail.value !== undefined) return e.detail.value;
    if (e.detail && e.detail.name !== undefined) return e.detail.name;
    if (e.detail !== undefined) return e.detail;
    if (e.target && e.target.value !== undefined) return e.target.value;
    return "";
  },
  onRoleUserSearchInput(e) {
    if (!this.data.showRolePopup) return;
    const keyword = (this.getEventValue(e) || "").trim();
    this.setData({ userSearchKeyword: keyword });
    if (!keyword || keyword.length < 2) {
      this.setData({ userSearchResults: [] });
      return;
    }
    this.searchUsers(keyword);
  },
  async searchUsers(keyword) {
    if (!keyword || keyword.length < 2) return;
    if (this.data.userSearchLoading) return;
    this.setData({ userSearchLoading: true });
    try {
      const params = { keyword };
      if (this.data.isSuperAdmin) {
        params.tenantId =
          this.data.roleForm.tenantId || this.data.currentTenantId || "";
      } else {
        params.tenantId = this.data.currentTenantId || "";
      }
      const res = await resources.searchUsers(params);
      const list = Array.isArray(res.list) ? res.list : [];
      this.setData({ userSearchResults: list });
    } catch (err) {
      console.warn("search users failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "搜索失败"),
        icon: "none",
      });
    } finally {
      this.setData({ userSearchLoading: false });
    }
  },
  onRolePickUser(e) {
    const dataset = e.currentTarget ? e.currentTarget.dataset : {};
    const openid = dataset.openid || "";
    if (!openid) return;
    const nickname = dataset.nickname || "";
    const tenantId = dataset.tenantId || "";
    const effectiveTenant = this.data.isSuperAdmin
      ? this.data.roleForm.tenantId ||
        tenantId ||
        this.data.currentTenantId ||
        ""
      : this.data.currentTenantId || "";
    const tenantIndex = (this.data.tenantOptions || []).findIndex(
      (option) => option.id === effectiveTenant
    );
    this.setData({
      roleForm: {
        ...this.data.roleForm,
        openid,
        nickname,
        tenantId: effectiveTenant || "",
      },
      userSearchKeyword: nickname,
      userSearchResults: [],
      roleTenantIndex: tenantIndex,
      roleFormTenantName:
        this.resolveTenantName(effectiveTenant) || effectiveTenant,
    });
  },
  onRoleTypeChange(e) {
    const value = this.getEventValue(e);
    let role = ROLE_STAFF;
    if (value === ROLE_SUPER_ADMIN) role = ROLE_SUPER_ADMIN;
    else if (value === ROLE_TENANT_ADMIN || value === "admin")
      role = ROLE_TENANT_ADMIN;
    else if (value === ROLE_MANAGER) role = ROLE_MANAGER;
    const updates = {
      "roleForm.role": role,
      "roleForm.assignedGroupIds":
        role === ROLE_STAFF ? this.data.roleForm.assignedGroupIds : [],
      "roleForm.assignedUnitIds":
        role === ROLE_STAFF ? this.data.roleForm.assignedUnitIds : [],
    };
    if (role === ROLE_SUPER_ADMIN) {
      updates["roleForm.tenantId"] = "";
      updates.roleTenantIndex = -1;
    } else if (!this.data.roleForm.tenantId && this.data.currentTenantId) {
      updates["roleForm.tenantId"] = this.data.currentTenantId;
      const idx = (this.data.tenantOptions || []).findIndex(
        (opt) => opt.id === this.data.currentTenantId
      );
      updates.roleTenantIndex = idx;
    }
    this.setData(updates, () => {
      if (role === ROLE_STAFF) {
        this.updateRoleAvailableUnits(this.data.roleForm.assignedGroupIds);
      } else {
        this.updateRoleAvailableUnits([]);
      }
    });
  },
  onRoleTenantPick(e) {
    const index = Number(this.getEventValue(e));
    if (Number.isNaN(index)) return;
    const option = (this.data.tenantOptions || [])[index];
    if (!option) return;
    this.setData(
      {
        "roleForm.tenantId": option.id || "",
        roleTenantIndex: index,
        roleFormTenantName: option.name || option.id,
      },
      () => {
        this.updateRoleAvailableUnits(this.data.roleForm.assignedGroupIds);
      }
    );
  },
  onRoleGroupChange(e) {
    if (this.data.roleForm.role !== ROLE_STAFF) return;
    const value = this.getEventValue(e);
    const list = Array.isArray(value)
      ? value
      : value && value.value !== undefined
      ? value.value
      : [];
    const assignedGroupIds = Array.isArray(list) ? list : [];
    this.setData({ "roleForm.assignedGroupIds": assignedGroupIds }, () => {
      this.updateRoleAvailableUnits(assignedGroupIds);
    });
  },
  onRoleUnitChange(e) {
    if (this.data.roleForm.role !== ROLE_STAFF) return;
    const value = this.getEventValue(e);
    const list = Array.isArray(value)
      ? value
      : value && value.value !== undefined
      ? value.value
      : [];
    const assignedUnitIds = Array.isArray(list) ? list : [];
    this.setData({ "roleForm.assignedUnitIds": assignedUnitIds }, () => {
      this.updateRoleSelectAllFlags();
    });
  },
  onBulkGroupAssignmentChange(e) {
    const groupIndex = Number(
      e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.index
        : 0
    );
    if (!Number.isFinite(groupIndex) || groupIndex <= 0) return;
    const value = this.getEventValue(e);
    const list = Array.isArray(value)
      ? value
      : value && value.detail
      ? value.detail
      : value;
    const normalizedList = (Array.isArray(list) ? list : [])
      .map((item) => {
        const num = Number(item);
        if (!Number.isFinite(num) || num <= 0) return null;
        return String(num);
      })
      .filter(Boolean);
    const assignments = {
      ...this.data.bulkConfig.assignments,
      [String(groupIndex)]: Array.from(new Set(normalizedList)),
    };
    const trimmed = this.normalizeBulkAssignments(
      assignments,
      this.data.bulkConfig.groupCount,
      this.data.bulkConfig.unitCount
    );
    const redistributed = this.redistributeAssignments(trimmed, groupIndex);
    this.setData({
      "bulkConfig.assignments": redistributed,
    });
  },
  onBulkEvenDistribution() {
    const { groupCount, unitCount } = this.data.bulkConfig;
    if (!groupCount || !unitCount) {
      wx.showToast({ title: "请先设置组数和单元数", icon: "none" });
      return;
    }
    const assignments = {};
    for (let unitIndex = 1; unitIndex <= unitCount; unitIndex += 1) {
      const groupIndex = ((unitIndex - 1) % groupCount) + 1;
      const key = String(groupIndex);
      if (!assignments[key]) assignments[key] = [];
      assignments[key].push(String(unitIndex));
    }
    this.setData({
      "bulkConfig.assignments": assignments,
    });
  },
  async onBulkApply() {
    if (this.data.bulkSaving) return;
    if (!this.data.currentTenantId) {
      wx.showToast({ title: "请先选择授权企业", icon: "none" });
      return;
    }
    const speciesId =
      this.data.bulkConfig.speciesId ||
      (this.data.speciesOptions[this.data.bulkSpeciesIndex] &&
        (this.data.speciesOptions[this.data.bulkSpeciesIndex].id ||
          this.data.speciesOptions[this.data.bulkSpeciesIndex]._id)) ||
      "";
    const groupCount = this.data.bulkConfig.groupCount;
    const unitCount = this.data.bulkConfig.unitCount;
    if (!speciesId) {
      wx.showToast({ title: "请选择物种", icon: "none" });
      return;
    }
    if (!groupCount) {
      wx.showToast({ title: "组数量需大于 0", icon: "none" });
      return;
    }
    const assignments = {};
    Object.keys(this.data.bulkConfig.assignments || {}).forEach((key) => {
      const list = this.data.bulkConfig.assignments[key] || [];
      assignments[key] = list
        .map((item) => Number(item))
        .filter((num) => Number.isFinite(num) && num > 0);
    });
    this.setData({ bulkSaving: true });
    try {
      await resources.syncGroupUnitStructure({
        speciesId,
        groupCount,
        unitCount,
        assignments,
        tenantId: this.data.currentTenantId || "",
      });
      wx.showToast({ title: "结构已同步" });
      await this.loadResourcesForTenant(this.data.currentTenantId, true);
    } catch (err) {
      console.error("sync group/unit structure failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "同步失败"),
        icon: "none",
      });
    } finally {
      this.setData({ bulkSaving: false });
    }
  },
  onRoleSearchInput(e) {
    const value = this.getEventValue(e);
    this.setData({ roleSearch: value });
  },
  async onRoleSearch() {
    if (this.data.roleListLoading) return;
    await this.loadUserRoles(true);
  },
  onRoleTabChange(e) {
    const detail = e && e.detail ? e.detail : {};
    const name = detail.name !== undefined ? detail.name : detail;
    if (!name) return;
    this.setData({ activeRoleTab: name }, () => {
      if (!this.data.showRolePopup) {
        this.onRoleReset();
      }
    });
  },
  onTapAddRole(e) {
    const dataset = e.currentTarget ? e.currentTarget.dataset : {};
    const roleKey = dataset.role || "";
    if (!roleKey) return;
    if (!this.canAssignRole(roleKey)) {
      wx.showToast({ title: "无权新增该角色", icon: "none" });
      return;
    }
    this.openRolePopup("create", roleKey);
  },
  openRolePopup(mode, roleKey, record = null) {
    const normalizedRole = roleKey || this.data.activeRoleTab || ROLE_STAFF;
    let tenantId = "";
    if (normalizedRole !== ROLE_SUPER_ADMIN) {
      tenantId =
        record && record.tenantId
          ? record.tenantId
          : this.data.currentTenantId || this.data.roleForm.tenantId || "";
      if (!tenantId) {
        wx.showToast({ title: "请先选择授权企业", icon: "none" });
        return;
      }
    }
    const roleTabs = this.data.roleTabs || [];
    if (
      !record &&
      roleTabs.length &&
      normalizedRole !== this.data.activeRoleTab
    ) {
      this.setData({ activeRoleTab: normalizedRole });
    }
    if (record) {
      const nickname =
        record.nicknameSnapshot || record.displayName || record.openid;
      const assignedGroupIds = Array.isArray(record.assignedGroupIds)
        ? record.assignedGroupIds.slice()
        : [];
      const assignedUnitIds = Array.isArray(record.assignedUnitIds)
        ? record.assignedUnitIds.slice()
        : [];
      const tenantIndex = (this.data.tenantOptions || []).findIndex(
        (option) => option.id === (record.tenantId || tenantId)
      );
      const tenantName =
        this.resolveTenantName(record.tenantId || tenantId) ||
        record.tenantName ||
        tenantId;
      this.setData(
        {
          showRolePopup: true,
          formMode: mode,
          roleForm: {
            openid: record.openid,
            nickname,
            role: normalizedRole,
            tenantId:
              normalizedRole === ROLE_SUPER_ADMIN
                ? ""
                : record.tenantId || tenantId || "",
            assignedGroupIds:
              normalizedRole === ROLE_STAFF ? assignedGroupIds : [],
            assignedUnitIds:
              normalizedRole === ROLE_STAFF ? assignedUnitIds : [],
          },
          roleEditingOpenid: record.openid,
          userSearchKeyword: nickname,
          userSearchResults: [],
          roleTenantIndex: tenantIndex,
          activeRoleTab: normalizedRole,
          roleFormTenantName: tenantName,
        },
        () => {
          this.updateRoleAvailableUnits(
            normalizedRole === ROLE_STAFF ? assignedGroupIds : []
          );
        }
      );
      return;
    }
    const tenantIndex = (this.data.tenantOptions || []).findIndex(
      (option) => option.id === tenantId
    );
    const tenantName = this.resolveTenantName(tenantId) || tenantId;
    this.setData(
      {
        showRolePopup: true,
        formMode: mode,
        roleForm: {
          openid: "",
          nickname: "",
          role: normalizedRole,
          tenantId: normalizedRole === ROLE_SUPER_ADMIN ? "" : tenantId,
          assignedGroupIds: [],
          assignedUnitIds: [],
        },
        roleEditingOpenid: "",
        userSearchKeyword: "",
        userSearchResults: [],
        roleTenantIndex: tenantIndex,
        roleFormTenantName:
          normalizedRole === ROLE_SUPER_ADMIN ? "" : tenantName,
        activeRoleTab: normalizedRole,
      },
      () => {
        this.updateRoleAvailableUnits([]);
      }
    );
  },
  onCloseRolePopup() {
    this.setData({ showRolePopup: false }, () => {
      this.onRoleReset();
    });
  },
  async onRoleSubmit() {
    if (this.data.roleSaving) return;
    const openid = (this.data.roleForm.openid || "").trim();
    if (!openid) {
      wx.showToast({ title: "请选择员工", icon: "none" });
      return;
    }
    const role = this.data.roleForm.role || ROLE_STAFF;
    if (this.data.isManager && role !== ROLE_STAFF) {
      wx.showToast({ title: "经理只能分配员工权限", icon: "none" });
      return;
    }
    let tenantId = "";
    if (role === ROLE_SUPER_ADMIN) {
      tenantId = "";
    } else if (this.data.isSuperAdmin) {
      tenantId = this.data.roleForm.tenantId || this.data.currentTenantId || "";
      if (!tenantId) {
        wx.showToast({ title: "请选择授权企业", icon: "none" });
        return;
      }
    } else {
      tenantId = this.data.currentTenantId || "";
      if (!tenantId) {
        wx.showToast({ title: "当前授权企业未知", icon: "none" });
        return;
      }
    }
    const targetTenantName =
      tenantId && role !== ROLE_SUPER_ADMIN
        ? this.resolveTenantName(tenantId) || tenantId
        : "未绑定公司";
    const targetRoleLabel = this.getRoleLabel(role);
    let requiresConfirm = false;
    let currentTenantId = "";
    let currentRoleCode = "";
    try {
      const existing = await resources.getUserRole(openid);
      currentTenantId = existing && existing.tenantId ? existing.tenantId : "";
      currentRoleCode = existing && existing.role ? existing.role : "";
      if (
        tenantId &&
        currentTenantId &&
        tenantId !== currentTenantId &&
        role !== ROLE_SUPER_ADMIN
      ) {
        requiresConfirm = true;
      }
    } catch (err) {
      console.warn("load existing role for confirmation failed", err);
    }
    if (requiresConfirm) {
      const currentTenantName =
        this.resolveTenantName(currentTenantId) || currentTenantId || "未绑定公司";
      const currentRoleLabel = this.getRoleLabel(
        currentRoleCode || ROLE_STAFF
      );
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: "确认更改",
          content: `该用户当前属于「${currentTenantName}」的「${currentRoleLabel}」，是否调整为「${targetTenantName}」的「${targetRoleLabel}」？`,
          confirmText: "更改",
          success: (res) => resolve(res.confirm),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return;
    }
    const payload = {
      openid,
      role,
      tenantId,
      nickname:
        this.data.roleForm.nickname || this.data.userSearchKeyword || "",
      assignedGroupIds:
        role === ROLE_STAFF ? this.data.roleForm.assignedGroupIds || [] : [],
      assignedUnitIds:
        role === ROLE_STAFF ? this.data.roleForm.assignedUnitIds || [] : [],
    };
    this.setData({ roleSaving: true });
    try {
      await resources.saveUserRole(payload);
      wx.showToast({ title: "权限已保存" });
      this.setData({ roleEditingOpenid: openid });
      await this.loadUserRoles(true);
      this.setData({ showRolePopup: false }, () => {
        this.onRoleReset();
      });
    } catch (err) {
      console.error("save user role failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "保存失败"),
        icon: "none",
      });
    } finally {
      this.setData({ roleSaving: false });
    }
  },
  onRoleReset() {
    const activeRole = this.data.activeRoleTab || ROLE_STAFF;
    const defaultTenantId =
      activeRole === ROLE_SUPER_ADMIN ? "" : this.data.currentTenantId || "";
    const tenantIndex = (this.data.tenantOptions || []).findIndex(
      (option) => option.id === defaultTenantId
    );
    this.setData(
      {
        roleForm: {
          openid: "",
          nickname: "",
          role: activeRole,
          tenantId: defaultTenantId,
          assignedGroupIds: [],
          assignedUnitIds: [],
        },
        roleEditingOpenid: "",
        userSearchKeyword: "",
        userSearchResults: [],
        roleTenantIndex: tenantIndex,
        roleFormTenantName:
          this.resolveTenantName(defaultTenantId) || defaultTenantId,
        roleGroupSelectAll: false,
        roleUnitSelectAll: false,
      },
      () => {
        this.updateRoleAvailableUnits([]);
      }
    );
  },
  async onRoleEdit(e) {
    const openid =
      e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.openid
        : "";
    if (!openid) return;
    const target = this.data.roleList.find(
      (item) => item && item.openid === openid
    );
    if (!target) return;
    const normalizedRole =
      target.role === "admin" ? ROLE_TENANT_ADMIN : target.role || ROLE_STAFF;
    const tenantId = target.tenantId || this.data.currentTenantId || "";
    if (
      this.data.isSuperAdmin &&
      tenantId &&
      tenantId !== this.data.currentTenantId
    ) {
      await this.loadResourcesForTenant(tenantId, true);
    }
    const assignedGroupIds = Array.isArray(target.assignedGroupIds)
      ? target.assignedGroupIds.slice()
      : [];
    const assignedUnitIds = Array.isArray(target.assignedUnitIds)
      ? target.assignedUnitIds.slice()
      : [];
    const nickname =
      target.nicknameSnapshot || (target.user && target.user.nickname) || "";
    this.openRolePopup("edit", normalizedRole, {
      ...target,
      role: normalizedRole,
      tenantId,
      assignedGroupIds,
      assignedUnitIds,
      openid,
      nicknameSnapshot: nickname,
    });
  },
  onRoleLoadMore() {
    if (this.data.roleListLoading || !this.data.roleListHasMore) return;
    this.loadUserRoles(false);
  },
  onRoleRemove(e) {
    const openid =
      e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.openid
        : "";
    if (!openid) return;
    wx.showModal({
      title: "重置权限",
      content:
        "确认将该员工移出公司并重置为普通员工吗？重置后需要重新分配管理组/单元才能访问数据。",
      confirmText: "移出",
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ roleSaving: true });
        try {
          const options = this.data.isSuperAdmin
            ? { tenantId: this.data.currentTenantId || "" }
            : {};
          await resources.removeUserRole(openid, options);
          if (this.data.roleForm.openid === openid) {
            this.onRoleReset();
          }
          wx.showToast({ title: "已重置" });
          await this.loadUserRoles(true);
        } catch (err) {
          console.error("remove user role failed", err);
          wx.showToast({
            title: resolveErrorMessage(err, "重置失败"),
            icon: "none",
          });
        } finally {
          this.setData({ roleSaving: false });
        }
      },
    });
  },
  onSpeciesInput(e) {
    const name = e.currentTarget.dataset.name;
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    const speciesForm = { ...this.data.speciesForm, [name]: value };
    this.setData({ speciesForm });
  },
  async onSaveSpecies() {
    const { speciesForm, currentTenantId } = this.data;
    if (!speciesForm.name || !speciesForm.name.trim()) {
      wx.showToast({ title: "请填写物种名称", icon: "none" });
      return;
    }
    if (!currentTenantId) {
      wx.showToast({ title: "请先选择授权企业", icon: "none" });
      return;
    }
    const payload = {
      id: (speciesForm.id || "").trim(),
      name: speciesForm.name.trim(),
      code: speciesForm.code
        ? speciesForm.code.trim()
        : speciesForm.name.trim(),
      tenantId: currentTenantId || "",
    };
    this.setData({ saving: true });
    try {
      await resources.saveSpecies(payload);
      wx.showToast({ title: "物种已保存" });
      this.resetSpeciesForm();
      await this.loadResourcesForTenant(currentTenantId, true);
    } catch (err) {
      console.error("save species failed", err);
      wx.showToast({
        title: resolveErrorMessage(err, "保存失败"),
        icon: "none",
      });
    } finally {
      this.setData({ saving: false });
    }
  },
  resetSpeciesForm() {
    this.setData({ speciesForm: { id: "", name: "", code: "" } });
  },
  onGroupInput(e) {
    const name = e.currentTarget.dataset.name;
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    const groupForm = { ...this.data.groupForm, [name]: value };
    this.setData({ groupForm });
  },
  onGroupSpeciesPick(e) {
    const index = Number(e.detail.value);
    if (Number.isNaN(index)) return;
    const option = this.data.speciesOptions[index];
    if (!option) return;
    const groupForm = { ...this.data.groupForm, speciesId: option.id };
    this.setData({ groupForm, groupSpeciesIndex: index });
  },
  async onSaveGroup() {
    if (!this.data.currentTenantId) {
      wx.showToast({ title: "请先选择授权企业", icon: "none" });
      return;
    }
    const { groupForm } = this.data;
    if (!groupForm.speciesId) {
      wx.showToast({ title: "请选择物种", icon: "none" });
      return;
    }
    if (!groupForm.name || !groupForm.name.trim()) {
      wx.showToast({ title: "请填写管理组名称", icon: "none" });
      return;
    }
    this.setData({ saving: true });
    try {
      await resources.saveGroup({
        tenantId: this.data.currentTenantId || "",
        id: (groupForm.id || "").trim(),
        speciesId: groupForm.speciesId,
        name: groupForm.name.trim(),
        description: groupForm.description || "",
      });
      wx.showToast({ title: "管理组已保存" });
      this.resetGroupForm();
      await this.loadResourcesForTenant(this.data.currentTenantId, true);
    } catch (err) {
      console.error("save group failed", err);
      wx.showToast({ title: err.message || "保存失败", icon: "none" });
    } finally {
      this.setData({ saving: false });
    }
  },
  resetGroupForm() {
    this.setData({
      groupForm: { id: "", speciesId: "", name: "", description: "" },
      groupSpeciesIndex: -1,
    });
  },
  onUnitInput(e) {
    const name = e.currentTarget.dataset.name;
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail;
    const unitForm = { ...this.data.unitForm, [name]: value };
    this.setData({ unitForm });
  },
  onUnitSpeciesPick(e) {
    const index = Number(e.detail.value);
    if (Number.isNaN(index)) return;
    const option = this.data.speciesOptions[index];
    if (!option) return;
    const availableUnitGroups = this.data.groupOptions.filter(
      (item) => item.speciesId === option.id
    );
    const unitForm = {
      ...this.data.unitForm,
      speciesId: option.id,
      groupId: availableUnitGroups[0] ? availableUnitGroups[0].id : "",
    };
    this.setData({
      unitForm,
      unitSpeciesIndex: index,
      availableUnitGroups,
      unitGroupIndex: availableUnitGroups.length ? 0 : -1,
    });
  },
  onUnitGroupPick(e) {
    const index = Number(e.detail.value);
    if (Number.isNaN(index)) return;
    const option = this.data.availableUnitGroups[index];
    if (!option) return;
    const unitForm = { ...this.data.unitForm, groupId: option.id };
    this.setData({ unitForm, unitGroupIndex: index });
  },
  async onSaveUnit() {
    if (!this.data.currentTenantId) {
      wx.showToast({ title: "请先选择授权企业", icon: "none" });
      return;
    }
    const { unitForm } = this.data;
    if (!unitForm.speciesId) {
      wx.showToast({ title: "请选择物种", icon: "none" });
      return;
    }
    if (!unitForm.groupId) {
      wx.showToast({ title: "请选择管理组", icon: "none" });
      return;
    }
    if (!unitForm.name || !unitForm.name.trim()) {
      wx.showToast({ title: "请填写单元名称", icon: "none" });
      return;
    }
    this.setData({ saving: true });
    try {
      await resources.saveUnit({
        tenantId: this.data.currentTenantId || "",
        id: (unitForm.id || "").trim(),
        speciesId: unitForm.speciesId,
        groupId: unitForm.groupId,
        name: unitForm.name.trim(),
        code: unitForm.code || "",
        location: unitForm.location || "",
        status: unitForm.status || "inactive",
        notes: unitForm.notes || "",
      });
      wx.showToast({ title: "养殖单元已保存" });
      this.resetUnitForm();
      await this.loadResourcesForTenant(this.data.currentTenantId, true);
    } catch (err) {
      console.error("save unit failed", err);
      wx.showToast({ title: err.message || "保存失败", icon: "none" });
    } finally {
      this.setData({ saving: false });
    }
  },
  resetUnitForm() {
    this.setData({
      unitForm: {
        id: "",
        speciesId: "",
        groupId: "",
        code: "",
        name: "",
        location: "",
        status: "inactive",
        notes: "",
      },
      unitSpeciesIndex: -1,
      unitGroupIndex: -1,
      availableUnitGroups: [],
    });
  },
  async onRefreshResources() {
    await this.loadResourcesForTenant(this.data.currentTenantId, true);
    wx.showToast({ title: "已刷新" });
  },
});
function normalizeTenantRecords(list = []) {
  return (Array.isArray(list) ? list : [])
    .map((item) => {
      if (!item) return null;
      const id = item._id || item.id || item.tenantId || "";
      if (!id) return null;
      const meta =
        item.meta && typeof item.meta === "object"
          ? item.meta
          : {};
      const metrics =
        meta.metrics && typeof meta.metrics === "object"
          ? meta.metrics
          : item.metrics && typeof item.metrics === "object"
          ? item.metrics
          : {};
      return {
        id,
        name: item.name || "",
        description: item.description || "",
        disabled: !!item.disabled,
        managerCount: Number.isFinite(item.managerCount)
          ? item.managerCount
          : Number(metrics.managerCount) || 0,
        employeeCount: Number.isFinite(item.employeeCount)
          ? item.employeeCount
          : Number(metrics.employeeCount) || 0,
        speciesCount: Number.isFinite(item.speciesCount)
          ? item.speciesCount
          : Number(metrics.speciesCount) || 0,
        resourceVersion: Number.isFinite(item.resourceVersion)
          ? item.resourceVersion
          : Number(meta.resourceVersion) || 0,
        meta,
      };
    })
    .filter(Boolean);
}
