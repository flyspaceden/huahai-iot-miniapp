const { displayError } = require('./labels');
const clone = value => JSON.parse(JSON.stringify(value));
const commandId = command => command && (command.body && command.body.client_command_id || command.client_command_id);
const stable = value => JSON.stringify(value === undefined ? null : value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function createRulePage(f, options) {
    const ordinary = options.ordinaryDraft;
    const initial = { loading: false, saving: false, error: '', notice: '', permissions: {}, ...options.data, ...(ordinary ? { ordinaryDraftPresent: false, ordinaryDraftConflict: false, ordinaryDraftBlocked: false, ordinaryDraftSaveError: '', ordinaryDraftBaseText: '', ordinaryDraftCurrentText: '', ordinaryDraftCanDiscard: false, ordinaryDraftLocalConflict: false } : {}) };
    const sameActor = scope => { const now = f.session.snapshot(); return scope && now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation; };
    function stored(page, key = page.ordinaryStorageKey) { const value = f.session.load(key, null), scope = f.session.snapshot(); return value && value.kind === 'ordinary-rule-form-v1' && value.userId === scope.userId && value.organizationId === scope.organizationId && value.object === key && value.base && typeof value.base === 'object' && !Array.isArray(value.base) && value.fields && typeof value.fields === 'object' && !Array.isArray(value.fields) ? value : null; }
    const page = {
        data: initial,
        onLoad(values = {}) { this.options = values; if (options.onLoad)
            options.onLoad.call(this, values); },
        onShow() { const returning = ordinary && this.hidden === true; this.hidden = false; const generation = f.session.snapshot().generation; if (f.session.subscribe)
            this.contextUnsubscribe = f.session.subscribe(() => { if (!this.hidden && f.session.snapshot().generation !== generation)
                this.clear('登录或公司已切换，请重新读取'); }); if (ordinary && ordinary.nativeSelection && this.data.selecting && generation === this.loadedGeneration && !this.unloaded)
            return; if (returning) this.skipOrdinarySave = true; return this.reload(); },
        onHide() { if (ordinary && !this.hidden)
            this.persistOrdinaryDraft(); this.hidden = true; if (this.contextUnsubscribe) {
            this.contextUnsubscribe();
            this.contextUnsubscribe = null;
        } if (!(ordinary && ordinary.nativeSelection && this.data.selecting))
            this.sequence = (this.sequence || 0) + 1; }, onUnload() { this.onHide(); if (ordinary) {
            this.unloaded = true;
            this.sequence = (this.sequence || 0) + 1;
        } },
        current(scope, sequence) { return !this.hidden && this.sequence === sequence && f.session.snapshot().generation === scope.generation; },
        clear(message = '') { this.sequence = (this.sequence || 0) + 1; this.ordinaryReady = false; this.setData({ ...clone(initial), error: message }); },
        fail(error, scope, sequence) { if (this.current(scope, sequence) || f.sessionExpired(error, scope)) {
            if ([401, 403].includes(error.status)) {
                this.clear(displayError(error));
                return;
            }
            this.setData({ error: displayError(error, '读取失败，请重试'), ...(ordinary && this.ordinaryRecord ? { ordinaryDraftPresent: true, ordinaryDraftBlocked: true, notice: '原草稿仍保留，重新读取成功后才能恢复。' } : {}) });
        } },
        async reload() { if (!f.requireCompany(this)) {
            this.clear();
            return;
        } if (ordinary && !this.skipOrdinarySave && !this.persistOrdinaryDraft())
            return; this.skipOrdinarySave = false; const preserveTarget = this.ordinaryDetached; const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1; this.loadedGeneration = scope.generation; this.ordinaryReady = false; this.ordinaryDetached = false; this.setData({ ...clone(initial), permissions: f.permissions(), loading: true }); try {
            if (ordinary) {
                this.ordinaryStorageKey = ordinary.key.call(this);
                if (this.ordinaryStorageKey.endsWith(':chooser') && ordinary.resumeKey) {
                    const key = f.session.load(ordinary.resumeKey, null);
                    if (typeof key === 'string' && key.startsWith(ordinary.prefix) && stored(this, key))
                        this.ordinaryStorageKey = key;
                }
                this.ordinaryRecord = stored(this);
                if (this.ordinaryRecord && ordinary.prepare && !preserveTarget)
                    ordinary.prepare.call(this, clone(this.ordinaryRecord.fields));
            }
            await options.load.call(this, scope, sequence);
            if (this.current(scope, sequence) && ordinary) {
                const actualKey = ordinary.key.call(this);
                if (actualKey !== this.ordinaryStorageKey) {
                    this.ordinaryStorageKey = actualKey;
                    this.ordinaryRecord = stored(this);
                }
                this.ordinaryScope = scope;
                this.ordinaryBaseline = clone(ordinary.capture.call(this));
                const failed = this.ordinaryFailedDraft;
                const memory = failed && sameActor(failed.scope) && failed.record.object === actualKey && !this.command && !this.data.pending ? failed : null;
                if (failed && !sameActor(failed.scope)) this.ordinaryFailedDraft = null;
                let localConflict = false;
                if (memory) {
                    const current = f.session.load(actualKey, null);
                    localConflict = stable(current) !== stable(memory.expected) && stable(current) !== stable(memory.record);
                    this.ordinaryRecord = clone(memory.record);
                }
                this.ordinaryCurrentBase = clone(ordinary.base.call(this, this.ordinaryRecord && this.ordinaryRecord.fields));
                this.ordinaryReady = true;
                this.setData({ ordinaryDraftCanDiscard: true });
                const record = this.ordinaryRecord;
                if (record && !this.command && !this.data.pending) {
                    if (!ordinary.allowed.call(this, record.fields)) {
                        this.setData({ ordinaryDraftPresent: true, ordinaryDraftBlocked: true, notice: '原草稿已保留，当前权限或可选资料不足，暂不能恢复。' });
                    }
                    else {
                        ordinary.restore.call(this, clone(record.fields));
                        this.setData({ ordinaryDraftPresent: true, ordinaryDraftConflict: !!preserveTarget || stable(record.base) !== stable(this.ordinaryCurrentBase), ordinaryDraftBaseText: ordinary.versionText ? ordinary.versionText(record.base) : '原版本', ordinaryDraftCurrentText: ordinary.versionText ? ordinary.versionText(this.ordinaryCurrentBase) : '当前版本', ordinaryDraftBlocked: localConflict, ordinaryDraftLocalConflict: localConflict, ordinaryDraftSaveError: memory ? memory.error : '' });
                    }
                }
            }
        }
        catch (error) {
            this.fail(error, scope, sequence);
        }
        finally {
            if (this.current(scope, sequence))
                this.setData({ loading: false });
        } },
        go(e) { if (this.loadedGeneration === f.session.snapshot().generation && !this.hidden)
            f.route(e.currentTarget.dataset.url); },
        ...options.methods
    };
    if (ordinary) {
        page.persistOrdinaryDraft = function () { if (!this.ordinaryReady || this.hidden || !sameActor(this.ordinaryScope) || this.data.loading || this.data.saving || this.data.pending || this.command || this.data.ordinaryDraftBlocked)
            return true; try {
            const fields = ordinary.capture.call(this);
            if (fields === null || fields === undefined)
                return true;
            if (!this.ordinaryRecord && stable(fields) === stable(this.ordinaryBaseline))
                return true;
            if (!ordinary.allowed.call(this, fields))
                return true;
            const failed = this.ordinaryFailedDraft;
            const current = f.session.load(this.ordinaryStorageKey, null);
            if (failed && sameActor(failed.scope) && failed.record.object === this.ordinaryStorageKey && stable(current) !== stable(failed.expected) && stable(current) !== stable(failed.record)) {
                this.setData({ ordinaryDraftPresent: true, ordinaryDraftBlocked: true, ordinaryDraftLocalConflict: true, ordinaryDraftSaveError: failed.error });
                return false;
            }
            const record = { kind: 'ordinary-rule-form-v1', userId: this.ordinaryScope.userId, organizationId: this.ordinaryScope.organizationId, object: this.ordinaryStorageKey, base: this.ordinaryRecord && (!ordinary.identity || ordinary.identity(this.ordinaryRecord.fields) === ordinary.identity(fields)) ? this.ordinaryRecord.base : clone(ordinary.base.call(this, fields)), fields: clone(fields) };
            this.ordinaryFailedDraft = { record, expected: failed && sameActor(failed.scope) && failed.record.object === this.ordinaryStorageKey ? failed.expected : clone(current), scope: { ...this.ordinaryScope }, error: '' };
            f.session.save(this.ordinaryStorageKey, record);
            if (ordinary.resumeKey)
                f.session.save(ordinary.resumeKey, this.ordinaryStorageKey);
            this.ordinaryRecord = record;
            this.ordinaryFailedDraft = null;
            this.setData({ ordinaryDraftPresent: true, ordinaryDraftSaveError: '', ordinaryDraftLocalConflict: false });
            return true;
        }
        catch (error) {
            const message = displayError(error, '本机草稿未保存，请留在当前页重试');
            if (this.ordinaryFailedDraft) this.ordinaryFailedDraft.error = message;
            this.setData({ ordinaryDraftPresent: true, ordinaryDraftSaveError: message });
            return false;
        } };
        page.clearOrdinaryDraft = function () { if (!sameActor(this.ordinaryScope))
            throw Error('账号或公司已切换，不能清理原草稿');
            this.ordinaryDiscardMemoryOnly = false;
            if (this.command && this.ordinaryFailedDraft) { this.ordinaryDetached = true; this.ordinaryReady = false; return; }
            const failed = this.ordinaryFailedDraft, current = failed ? f.session.load(this.ordinaryStorageKey, null) : null;
            if (failed && sameActor(failed.scope) && stable(current) !== stable(failed.expected) && stable(current) !== stable(failed.record)) {
                this.ordinaryFailedDraft = null; this.ordinaryRecord = null; this.ordinaryReady = false; this.ordinaryDiscardMemoryOnly = true;
                this.setData({ ordinaryDraftPresent: false, ordinaryDraftConflict: false, ordinaryDraftBlocked: false, ordinaryDraftLocalConflict: false, ordinaryDraftSaveError: '' });
                return;
            }
            if (this.command && this.ordinaryRecord && (this.ordinaryRecord.submittedCommandId !== commandId(this.command) || ordinary.commandMatches && !ordinary.commandMatches(this.ordinaryRecord.fields, this.command))) {
            this.ordinaryDetached = true;
            this.ordinaryReady = false;
            return;
        } f.session.save(this.ordinaryStorageKey, null); if (ordinary.resumeKey && f.session.load(ordinary.resumeKey, null) === this.ordinaryStorageKey)
            f.session.save(ordinary.resumeKey, null); this.ordinaryDetached = false; this.ordinaryRecord = null; this.ordinaryFailedDraft = null; this.ordinaryReady = false; this.setData({ ordinaryDraftPresent: false, ordinaryDraftConflict: false, ordinaryDraftBlocked: false, ordinaryDraftLocalConflict: false, ordinaryDraftSaveError: '' }); };
        page.discardOrdinaryDraft = async function discardOrdinaryDraft() { if (!this.data.ordinaryDraftCanDiscard || this.hidden || !sameActor(this.ordinaryScope) || this.data.loading || this.data.saving || this.data.pending || this.command)
            return; try {
            this.clearOrdinaryDraft();
            if (ordinary.discard && !this.ordinaryDiscardMemoryOnly)
                ordinary.discard.call(this);
            this.ordinaryDiscardMemoryOnly = false;
            this.skipOrdinarySave = true;
            return this.reload();
        }
        catch (error) {
            this.setData({ ordinaryDraftSaveError: displayError(error, '草稿暂未清理，请重试，当前输入仍保留') });
        } };
        page.confirmOrdinaryDraft = async function confirmOrdinaryDraft() { if (this.hidden || !sameActor(this.ordinaryScope) || this.data.loading || this.data.saving || this.data.pending || this.command || !this.ordinaryRecord || !this.data.ordinaryDraftConflict || this.data.ordinaryDraftBlocked)
            return; const shown = stable(this.ordinaryCurrentBase); if (!this.persistOrdinaryDraft())
            return; await this.reload(); if (!this.ordinaryReady || this.data.error || this.data.pending || this.command || this.data.ordinaryDraftBlocked || !sameActor(this.ordinaryScope))
            return; if (stable(this.ordinaryCurrentBase) !== shown) {
            this.setData({ ordinaryDraftConflict: true, notice: '资料又有新版本，请重新核对后继续。' });
            return;
        } const scope = this.ordinaryScope, sequence = this.sequence; try {
            const fields = ordinary.rebase ? await ordinary.rebase.call(this, clone(this.ordinaryRecord.fields), () => this.current(scope, sequence)) : clone(this.ordinaryRecord.fields);
            if (!this.current(scope, sequence))
                return;
            if (!ordinary.allowed.call(this, fields))
                throw Error('草稿引用的资料已变化，请重新选择或放弃原修改');
            const record = { ...this.ordinaryRecord, base: clone(this.ordinaryCurrentBase), fields: clone(fields) };
            f.session.save(this.ordinaryStorageKey, record);
            this.ordinaryRecord = record;
            if (ordinary.acknowledged)
                ordinary.acknowledged.call(this);
            ordinary.restore.call(this, clone(fields), true);
            this.setData({ ordinaryDraftConflict: false, ordinaryDraftSaveError: '', notice: '已核对当前版本，原输入已保留；仍需手动保存。' });
        }
        catch (error) {
            if (this.current(scope, sequence))
                this.setData({ ordinaryDraftConflict: true, ordinaryDraftSaveError: displayError(error) });
        } };
        for (const name of [...(ordinary.watch || []), ...(ordinary.commits || []), ...(ordinary.discards || []), ...(ordinary.accepts || []), 'retry']) {
            const method = page[name];
            if (typeof method !== 'function')
                throw Error('草稿操作未配置');
            const commit = (ordinary.commits || []).includes(name), receipt = name === 'retry', accept = (ordinary.accepts || []).includes(name), discard = (ordinary.discards || []).includes(name);
            page[name] = function (...args) { if (discard) {
                if (this.hidden || !sameActor(this.ordinaryScope) || this.data.loading || this.data.saving || this.data.pending || this.command)
                    return;
                try {
                    if (this.ordinaryRecord || this.data.ordinaryDraftPresent)
                        this.clearOrdinaryDraft();
                    if (this.ordinaryDiscardMemoryOnly) { this.ordinaryDiscardMemoryOnly = false; this.skipOrdinarySave = true; return this.reload(); }
                    if (ordinary.discard)
                        ordinary.discard.call(this);
                    const value = method.apply(this, args);
                    this.ordinaryBaseline = clone(ordinary.capture.call(this));
                    this.ordinaryCurrentBase = clone(ordinary.base.call(this));
                    this.ordinaryReady = true;
                    this.setData({ ordinaryDraftCanDiscard: true });
                    return value;
                }
                catch (error) {
                    this.setData({ ordinaryDraftSaveError: displayError(error, '草稿暂未清理，请重试') });
                    return;
                }
            } if (commit && (!this.ordinaryReady || this.hidden || !sameActor(this.ordinaryScope) || this.data.loading || this.data.saving)) {
                return;
            } if (commit && (this.data.ordinaryDraftConflict || this.data.ordinaryDraftBlocked)) {
                this.setData({ error: '请先核对草稿与当前版本，或明确放弃原修改。' });
                return;
            } if (commit && !this.persistOrdinaryDraft())
                return;
            if ((commit || receipt) && ordinary.pendingKey && !this.hidden && sameActor(this.ordinaryScope)) {
                try {
                    const key = ordinary.pendingKey.call(this), durable = f.session.load(key, null);
                    if (commit && (durable || this.command)) {
                        if (durable) this.command = clone(durable);
                        else f.session.save(key, this.command);
                        this.setData({ pending: true, error: '原请求尚待核对，当前输入已保留，请先继续确认原请求。' });
                        return this.reload();
                    }
                    if (receipt && this.command) {
                        if (durable && stable(durable) !== stable(this.command)) {
                            this.command = clone(durable);
                            this.setData({ pending: true, error: '已找到原请求，请重新核对后继续。' });
                            return this.reload();
                        }
                        if (!durable) f.session.save(key, this.command);
                        const id = commandId(this.command);
                        if (id && (this.ordinaryCreating || this.ordinaryCreatedCommandId === id)) {
                            this.ordinaryCreatedCommandId = id;
                            if (this.ordinaryRecord) {
                                const record = { ...this.ordinaryRecord, submittedCommandId: id };
                                f.session.save(this.ordinaryStorageKey, record);
                                this.ordinaryRecord = record;
                            }
                        }
                    }
                }
                catch (error) {
                    this.setData({ pending: !!this.command, error: displayError(error, '原请求尚未保存在本机，请重试，未发起新操作') });
                    return;
                }
            }
            let value;
            if (commit) {
                this.ordinaryCreating = true;
                try {
                    value = method.apply(this, args);
                    if (this.command) this.ordinaryCreatedCommandId = commandId(this.command);
                }
                finally { this.ordinaryCreating = false; }
            }
            else value = method.apply(this, args);
            if (accept) {
                const done = result => { if (this.ordinaryReady && !this.hidden && sameActor(this.ordinaryScope) && !this.data.pending && !this.command && !this.data.error && !this.data.conflict && this.ordinaryRecord) {
                    try {
                        const fields = ordinary.capture.call(this);
                        if (!ordinary.allowed.call(this, fields))
                            return result;
                        const record = { ...this.ordinaryRecord, base: clone(ordinary.base.call(this, fields)), fields: clone(fields) };
                        f.session.save(this.ordinaryStorageKey, record);
                        if (ordinary.acknowledged)
                            ordinary.acknowledged.call(this);
                        this.ordinaryRecord = record;
                        this.ordinaryCurrentBase = clone(record.base);
                        this.setData({ ordinaryDraftConflict: false, ordinaryDraftSaveError: '' });
                    }
                    catch (error) {
                        this.setData({ ordinaryDraftConflict: true, ordinaryDraftSaveError: displayError(error) });
                    }
                } return result; };
                return value && typeof value.then === 'function' ? value.then(done) : done(value);
            } if (commit || receipt) {
                const done = result => { if (this.ordinaryDetached && !this.hidden && sameActor(this.ordinaryScope) && !this.data.pending && !this.command) {
                    this.setData({ ordinaryDraftPresent: true, ordinaryDraftBlocked: true, notice: '另有未保存的修改仍保留，请重新读取后核对，或明确放弃。' });
                    return result;
                } if (!this.hidden && sameActor(this.ordinaryScope) && !this.data.pending && !this.command && !this.ordinaryRecord) {
                    this.ordinaryStorageKey = ordinary.key.call(this);
                    this.ordinaryBaseline = clone(ordinary.capture.call(this));
                    this.ordinaryCurrentBase = clone(ordinary.base.call(this));
                    this.ordinaryReady = true;
                } return result; };
                return value && typeof value.then === 'function' ? value.then(done) : done(value);
            } if (value && typeof value.then === 'function')
                return value.then(result => { this.persistOrdinaryDraft(); return result; }); this.persistOrdinaryDraft(); return value; };
        }
    }
    return page;
}
module.exports = { createRulePage };
