const resources = require("../../../services/resources");

const PAGE_SIZE = 20;

Page({
  data: {
    loading: true,
    loadingMore: false,
    list: [],
    hasMore: true,
    nextOffset: 0,
    refreshing: false,
  },
  async onLoad() {
    await this.loadLogs(true);
  },
  async onPullDownRefresh() {
    await this.loadLogs(true);
    wx.stopPullDownRefresh();
  },
  async onReachListBottom() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    await this.loadLogs(false);
  },
  async loadLogs(reset = false) {
    if (this._loadingPromise) return;
    const offset = reset ? 0 : this.data.nextOffset;
    const stateUpdates = {};
    if (reset) {
      stateUpdates.loading = true;
      stateUpdates.hasMore = true;
    } else {
      stateUpdates.loadingMore = true;
    }
    this.setData(stateUpdates);
    this._loadingPromise = resources.listAuditLogs({
      limit: PAGE_SIZE,
      offset,
    });
    try {
      const res = await this._loadingPromise;
      const list = Array.isArray(res.list) ? res.list : [];
      const nextOffset =
        typeof res.nextOffset === "number" ? res.nextOffset : offset + list.length;
      const hasMore = !!res.hasMore;
      this.setData({
        list: reset ? list : this.data.list.concat(list),
        nextOffset,
        hasMore,
      });
    } catch (err) {
      console.warn("load audit logs failed", err);
      wx.showToast({
        title: err && err.message ? err.message : "加载失败",
        icon: "none",
      });
    } finally {
      this.setData({
        loading: false,
        loadingMore: false,
      });
      this._loadingPromise = null;
    }
  },
});
