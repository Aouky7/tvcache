// ==UserScript==
// @name         MissAV
// @namespace    gmspider
// @version      2026.12.03.3
// @description  MissAV GMSpider
// @author       Luomo
// @match        https://missav.*/*
// @require      https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.slim.min.js
// @grant        unsafeWindow
// ==/UserScript==
console.log(JSON.stringify(GM_info));
(function () {
    const GMSpiderArgs = {};
    if (typeof GmSpiderInject !== 'undefined') {
        let args = JSON.parse(GmSpiderInject.GetSpiderArgs());
        GMSpiderArgs.fName = args.shift();
        GMSpiderArgs.fArgs = args;
    } else {
        GMSpiderArgs.fName = "detailContent";
        GMSpiderArgs.fArgs = [true];
    }
    Object.freeze(GMSpiderArgs);

    // ===== 账号：免 Cookie 导出，脚本内用账号密码登录 =====
    // 配置示例：https://missav.ws/cn/saved#lg=邮箱|密码
    const LOGIN_FLAG = "missav_login_ok";
    const SCRIPT_VER = "v2026.12.03.3";

    function readCred() {
        const h = location.hash || "";
        const m = h.match(/lg=([^&#]+)/);
        if (!m) return null;
        const s = decodeURIComponent(m[1]);
        const i = s.indexOf("|");
        if (i < 0) return null;
        return {email: s.slice(0, i).trim(), password: s.slice(i + 1)};
    }

    async function fetchHtml(url, opt) {
        const r = await fetch(url, Object.assign({credentials: "include"}, opt || {}));
        return await r.text();
    }

    function looksLoggedIn(html) {
        if (!html) return false;
        const head = html.slice(0, 60000);
        // 明确的登出入口 = 已登录
        if (/sign_out|sign-out|logout|登出|退出登入|我的片單|我的片单/i.test(head)) return true;
        // 明确的登录入口 = 未登录
        if (/users\/sign_in|\/login|登入|登录|登錄/i.test(head) && !/sign_out/i.test(head)) return false;
        // 兜底：有收藏卡片视为已登录
        return /class="thumbnail/i.test(head);
    }

    let LOGIN_DIAG = [];
    function diag(k, v) { LOGIN_DIAG.push(k + ": " + v); console.log("[missav]", k, v); }

    async function discoverLoginUrls() {
        const urls = [];
        const push = function (u) {
            if (!u) return;
            u = u.split("#")[0];
            if (!urls.includes(u)) urls.push(u);
        };
        ["/cn/login", "/login", "/users/sign_in", "/cn/users/sign_in", "/cn/sign_in", "/sign_in"].forEach(push);
        try {
            const home = await fetchHtml("/cn/");
            const doc = new DOMParser().parseFromString(home, "text/html");
            jQuery(doc).find("a[href]").each(function () {
                const h = jQuery(this).attr("href") || "";
                if (/sign_in|signin|login|登入|登录|登錄/i.test(h)) push(h);
            });
            const m = home.match(/["\'](\/[^"\']*(?:sign_in|\/login)[^"\']*)["\']/i);
            if (m) push(m[1]);
            diag("首页链接", urls.length + " 个候选");
        } catch (e) {
            diag("首页", "读取失败 " + String(e).slice(0, 50));
        }
        return urls;
    }

    async function submitForm(path, cred) {
        const res = await fetch(path, {credentials: "include"});
        diag("GET " + path, res.status + " / " + (await res.clone().text()).length + "B");
        if (res.status !== 200) return false;
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        let form = null;
        jQuery(doc).find("form").each(function () {
            if (jQuery(this).find('input[type=password]').length) form = this;
        });
        if (!form) { diag("表单", "该页没有密码表单"); return false; }
        const actionAttr = jQuery(form).attr("action") || path;
        let action;
        try { action = new URL(actionAttr, location.origin).href; } catch (e) { action = location.origin + path; }
        const method = (jQuery(form).attr("method") || "post").toUpperCase();
        const body = new URLSearchParams();
        const names = [];
        jQuery(form).find("input[name]").each(function () {
            const n = jQuery(this).attr("name");
            const t = (jQuery(this).attr("type") || "text").toLowerCase();
            const v = jQuery(this).attr("value") || "";
            names.push(n);
            if (t === "password") body.set(n, cred.password);
            else if (t === "email" || /email|mail|account|username|user\[|login/i.test(n)) body.set(n, cred.email);
            else if (t === "submit" || t === "button") return;
            else body.set(n, v);
        });
        diag("表单", action.replace(location.origin, "") + " | " + names.join(",").slice(0, 90));
        const r = await fetch(action, {
            method: method,
            credentials: "include",
            headers: {"Content-Type": "application/x-www-form-urlencoded"},
            body: body.toString()
        });
        diag("POST", r.status + (r.redirected ? " 跳转" : ""));
        return true;
    }

    async function doLogin(cred) {
        LOGIN_DIAG = [];
        diag("账号", cred.email);
        const urls = await discoverLoginUrls();
        for (const u of urls) {
            try {
                const tried = await submitForm(u, cred);
                if (!tried) continue;
                const check = await fetchHtml("/cn/saved");
                if (looksLoggedIn(check)) {
                    diag("结果", "登录成功");
                    try { sessionStorage.setItem(LOGIN_FLAG, "1"); } catch (e) {}
                    return true;
                }
                diag("结果", "提交后仍未登录");
            } catch (e) {
                diag("异常 " + u, String(e).slice(0, 60));
            }
            if (LOGIN_DIAG.length > 12) break;
        }
        return false;
    }

    async function ensureLogin() {
        if (!LOGIN_DIAG.length) {
            LOGIN_DIAG = [];
            diag("页面", location.pathname + (location.hash ? location.hash.slice(0, 12) + "..." : " 无参数"));
            diag("凭据", readCred() ? "已读取到账号" : "地址里没有 #lg= 参数");
        }
        try { if (sessionStorage.getItem(LOGIN_FLAG) === "1") return true; } catch (e) {}
        // 先探测当前是否已登录，省掉重复登录
        try {
            const html = await fetchHtml("/cn/saved");
            diag("收藏页", looksLoggedIn(html) ? "已是登录状态" : "未登录（页面长度 " + html.length + "）");
            if (looksLoggedIn(html)) {
                try { sessionStorage.setItem(LOGIN_FLAG, "1"); } catch (e) {}
                return true;
            }
        } catch (e) { diag("收藏页", "请求失败 " + String(e).slice(0, 60)); }
        const cred = readCred();
        if (!cred) return false;
        const ok = await doLogin(cred);
        if (ok) {
            try { history.replaceState(null, "", location.href.split("#")[0]); } catch (e) {}
        }
        return ok;
    }

    function parseThumbsFromHtml(html, result) {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const $d = jQuery(doc);
        $d.find(".gap-5 .thumbnail, div.thumbnail").each(function () {
            const id = $d(this).find(".text-secondary").attr("alt");
            if (!id) return;
            if (result.list.some(function (v) { return v.vod_id === id; })) return;
            result.list.push({
                vod_id: id,
                vod_name: $d(this).find(".text-secondary").text().trim(),
                vod_pic: $d(this).find("img").data("src") || $d(this).find("img").attr("src"),
                vod_year: $d(this).find(".right-1").text().trim(),
                vod_remarks: $d(this).find(".left-1").text().trim()
            });
        });
        return result;
    }

    // ===== 账号：从首页 loadUrl 的 #ck= 片段注入登录 Cookie =====
    function seedCookieFromHash() {
        const hash = location.hash || "";
        const idx = hash.indexOf("ck=");
        if (idx < 0) return false;
        const raw = decodeURIComponent(hash.slice(idx + 3));
        const host = location.hostname.replace(/^www\./, "");
        const tasks = [];
        raw.split(";").forEach(function (pair) {
            const i = pair.indexOf("=");
            if (i < 1) return;
            const name = pair.slice(0, i).trim();
            const value = pair.slice(i + 1).trim();
            if (!name || !value) return;
            try {
                document.cookie = name + "=" + value + "; path=/; domain=" + host;
                document.cookie = name + "=" + value + "; path=/";
            } catch (e) { console.warn("cookie js fail", name, e); }
            try {
                if (typeof GM !== "undefined" && GM.cookie && GM.cookie.set) {
                    tasks.push(GM.cookie.set({url: "https://" + location.host + "/", name: name, value: value}));
                }
            } catch (e) { console.warn("cookie GM fail", name, e); }
        });
        const clean = location.href.split("#")[0];
        const go = function () { location.replace(clean); };
        if (tasks.length) { Promise.all(tasks).then(go).catch(go); setTimeout(go, 2500); }
        else { setTimeout(go, 300); }
        return true;
    }
    if (seedCookieFromHash()) {
        return;
    }
    const GmSpider = (function () {
        const filter = {
            key: "filter",
            name: "过滤",
            value: [{
                n: "所有",
                v: ""
            }, {
                n: "单人作品",
                v: "&filters=individual"
            }, {
                n: "多人作品",
                v: "&filters=multiple"
            }, {
                n: "中文字幕",
                v: "&filters=chinese-subtitle"
            }]
        };
        const filterWithoutSort = [
            filter
        ];
        const defaultFilter = [
            filter,
            {
                key: "sort",
                name: "排序方式",
                value: [
                    {
                        n: "发行日期",
                        v: "&sort=released_at"
                    },
                    {
                        n: "最近更新",
                        v: "&sort=published_at"
                    },
                    {
                        n: "收藏数",
                        v: "&sort=saved"
                    },
                    {
                        n: "今日浏览数",
                        v: "&sort=today_views"
                    },
                    {
                        n: "本周浏览数",
                        v: "&sort=weekly_views"
                    },
                    {
                        n: "本月浏览数",
                        v: "&sort=monthly_views"
                    },
                    {
                        n: "总浏览数",
                        v: "&sort=views"
                    }
                ]
            }];

        function parsePageCount() {
            const n = parseInt($("#price-currency").text().replace(/[^0-9]/ig, ""));
            return isNaN(n) || n < 1 ? 1 : n;
        }

        function collectThumbs(result) {
            $(".gap-5 .thumbnail, div.thumbnail").each(function (i) {
                const id = $(this).find(".text-secondary").attr("alt");
                if (!id) return;
                if (result.list.some(function (v) { return v.vod_id === id; })) return;
                result.list.push({
                    vod_id: id,
                    vod_name: $(this).find(".text-secondary").text().trim(),
                    vod_pic: $(this).find("img").data("src") || $(this).find("img").attr("src"),
                    vod_year: $(this).find(".right-1").text().trim(),
                    vod_remarks: $(this).find(".left-1").text().trim(),
                })
            });
            return result;
        }

        function pageList(result) {
            result.pagecount = parsePageCount();
            result.total = result.pagecount * result.limit;
            return collectThumbs(result);
        }

        function categoryList(result) {
            $(".gap-4 div").each(function () {
                result.list.push({
                    vod_id: getCategoryFromUrl($(this).find(".text-nord13").attr("href")),
                    vod_name: $(this).find(".text-nord13").text().trim(),
                    vod_remarks: $(this).find(".text-nord10 a").text().trim(),
                    vod_tag: "folder",
                    style: {
                        "type": "rect",
                        "ratio": 2
                    }
                })
            });
            result.limit = 36;
            result.pagecount = parsePageCount();
            result.total = result.pagecount * result.limit;
            return result;
        }

        function getCategoryFromUrl(url) {
            return url.split('/cn/').at(1);
        }

        function formatDetail(detail, ...keys) {
            let format = "";
            for (let key of keys) {
                format += key in detail ? (Array.isArray(detail[key]) ? detail[key].join(" ") : detail[key]) : "";
            }
            return format;
        }

        return {
            homeContent: async function (filter) {
                let result = {
                    class: [
                        {type_id: "saved", type_name: "我的收藏"},
                        {type_id: "account", type_name: "账号状态"},
                        {type_id: "new", type_name: "所有影片"},
                        {type_id: "madou", type_name: "麻豆传媒"},
                        {type_id: "chinese-subtitle", type_name: "中文字幕"},
                        {type_id: "uncensored-leak", type_name: "无码流出"},
                        {type_id: "actresses/ranking", type_name: "热门女优"},
                        {type_id: "makers", type_name: "发行商"},
                        {type_id: "genres", type_name: "类型"},
                    ],
                    filters: {
                        "saved": defaultFilter,
                        "account": [],
                        "new": defaultFilter,
                        "madou": defaultFilter,
                        "chinese-subtitle": defaultFilter,
                        "uncensored-leak": defaultFilter,
                        "actresses/ranking": defaultFilter,
                        "makers": defaultFilter,
                        "genres": defaultFilter
                    },
                    list: []
                };
                if (/\/(saved|login)|sign_in/.test(location.pathname)) {
                    await ensureLogin();
                    const html = await fetchHtml("https://missav.ws/cn/saved");
                    if (!looksLoggedIn(html)) {
                        console.warn("[missav] 未登录，收藏页为空");
                    }
                    parseThumbsFromHtml(html, result);
                    return result;
                }
                if (/(lg|ck)=/.test(location.hash)) {
                    // 主站首次带登录参数：先登录，再按当前页正常解析
                    await ensureLogin();
                }
                {
                    $(".gap-5:eq(5) .thumbnail").each(function () {
                        result.list.push({
                            vod_id: $(this).find(".text-secondary").attr("alt"),
                            vod_name: $(this).find(".text-secondary").text().trim(),
                            vod_pic: $(this).find("img").data("src"),
                            vod_year: $(this).find(".absolute").text().trim()
                        })
                    });
                }
                console.log(result);
                return result;
            },
            categoryContent: async function (tid, pg, filter, extend) {
                let result = {
                    list: [],
                    limit: 12,
                    total: 0,
                    page: pg,
                    pagecount: 0
                };
                if (tid === "account") {
                    const logged = await ensureLogin();
                    result.list.push({
                        vod_id: "saved", vod_tag: "folder",
                        vod_name: "脚本版本",
                        vod_remarks: SCRIPT_VER + (typeof GM !== "undefined" && GM.cookie ? " · cookie接口可用" : " · 无cookie接口"),
                        vod_pic: ""
                    });
                    // 把登录过程的每一步作为条目展示，便于定位失败原因
                    if (!logged) {
                        LOGIN_DIAG.forEach(function (line) {
                            result.list.push({
                                vod_id: "saved", vod_tag: "folder",
                                vod_name: "诊断",
                                vod_remarks: line,
                                vod_pic: ""
                            });
                        });
                    }
                    let html = "";
                    try { html = await fetchHtml("https://missav.ws/cn/saved"); } catch (e) {}
                    const doc = new DOMParser().parseFromString(html, "text/html");
                    const $d = jQuery(doc);
                    const saved = [];
                    $d.find(".gap-5 .thumbnail, div.thumbnail").each(function () {
                        const id = $d(this).find(".text-secondary").attr("alt");
                        if (!id) return;
                        saved.push({
                            id: id,
                            name: $d(this).find(".text-secondary").text().trim(),
                            pic: $d(this).find("img").data("src") || $d(this).find("img").attr("src")
                        });
                    });
                    const cred = readCred();

                    if (!logged) {
                        result.list.push({
                            vod_id: "saved", vod_tag: "folder",
                            vod_name: "未登录",
                            vod_remarks: "在配置首页地址后加 #lg=邮箱|密码",
                            vod_pic: ""
                        });
                        result.list.push({
                            vod_id: "saved", vod_tag: "folder",
                            vod_name: "说明",
                            vod_remarks: "登录后此处显示收藏数与本机最近收藏",
                            vod_pic: ""
                        });
                    } else {
                        result.list.push({
                            vod_id: "saved", vod_tag: "folder",
                            vod_name: "已登录",
                            vod_remarks: "收藏共 " + saved.length + " 条 · 点此查看全部",
                            vod_pic: ""
                        });
                        if (cred) {
                            result.list.push({
                                vod_id: "saved", vod_tag: "folder",
                                vod_name: "账号",
                                vod_remarks: cred.email.replace(/^(.{2}).*(@.*)$/, "$1***$2"),
                                vod_pic: ""
                            });
                        }
                        saved.slice(0, 8).forEach(function (v) {
                            result.list.push({
                                vod_id: v.id,
                                vod_name: v.name,
                                vod_remarks: "最近收藏",
                                vod_pic: v.pic
                            });
                        });
                    }
                    result.limit = 20;
                    result.pagecount = 1;
                    result.total = result.list.length;
                    return result;
                }
                if (tid === "saved") {
                    await ensureLogin();
                    const html = await fetchHtml("https://missav.ws/cn/saved?page=" + (pg || 1));
                    parseThumbsFromHtml(html, result);
                    result.pagecount = parsePageCount();
                    result.total = result.pagecount * result.limit;
                    return result;
                }
                if (tid === "actresses/ranking") {
                    $(".gap-4 .space-y-4").each(function () {
                        result.list.push({
                            vod_id: getCategoryFromUrl($(this).find(".space-y-2 a").attr("href")),
                            vod_name: $(this).find(".truncate").text().trim(),
                            vod_pic: $(this).find("img").length > 0 ? $(this).find("img").attr("src") : "",
                            vod_remarks: $(this).find(".text-sm").text().trim(),
                            vod_tag: "folder",
                            style: {
                                "type": "rect",
                                "ratio": 1
                            }
                        })
                    });
                    result.limit = 100;
                    result.total = 100;
                    result.pagecount = 1;
                } else if (tid === "makers") {
                    function getNavs(name) {
                        $("nav.hidden .relative a.group span:contains('" + name + "')").parents(".relative:first").find(".py-1 a").each(function () {
                            result.list.push({
                                vod_id: getCategoryFromUrl($(this).attr("href")),
                                vod_name: $(this).text().trim(),
                                vod_remarks: name,
                                vod_tag: "folder",
                                style: {
                                    "type": "rect",
                                    "ratio": 2
                                }
                            })
                        })
                    }

                    if (pg == 1) {
                        getNavs("国产 AV");
                        getNavs("无码影片");
                        getNavs("素人");
                    }
                    result = categoryList(result)
                } else if (tid === "genres") {
                    result = categoryList(result)
                } else {
                    result = pageList(result);
                }
                return result;
            },
            detailContent: function (ids) {
                let detail = {};
                // 播放地址兜底：优先页面全局 hls.url，取不到再从 DOM 里找 m3u8
                function pickPlayUrl() {
                    let u = (typeof hls !== 'undefined' && hls && hls.url) ? hls.url : '';
                    if (!u) {
                        const html = document.documentElement.innerHTML;
                        const m = html.match(/https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/);
                        if (m) u = m[0].replace(/\\\//g, '/');
                    }
                    return u || '';
                }
                $(".space-y-2:not(.list-disc) .text-secondary").each(function () {
                    const key = $(this).find("span:first").text().replace(":", "");
                    if ($(this).find("a").length === 0) {
                        detail[key] = $(this).find("span:first").remove().end().text().trim();
                    } else {
                        detail[key] = [];
                        $(this).find("a").each(function () {
                            const id = getCategoryFromUrl($(this).attr("href"));
                            const name = $(this).text();
                            detail[key].push(`[a=cr:{"id":"${id}","name":"${name}"}/]${name}[/a]`);
                        })
                    }
                });

                console.log($('a.items-center:contains("显示更多")'));
                const vod = {
                    vod_id: ids[0],
                    vod_name: ids[0].toUpperCase(),
                    vod_pic: $("head link[as=image]").attr("href"),
                    vod_year: $("#space-y-2 time").text(),
                    vod_remarks: formatDetail(detail, "类型"),
                    vod_actor: formatDetail(detail, "女优"),
                    vod_content: $('a.items-center:contains("显示更多")').length > 0 ? $("head meta[name=description]").attr("content") : $("head meta[property='og:title']").attr("content"),
                    vod_play_from: "MissAV",
                    vod_play_url: "多视轨$" + pickPlayUrl(),
                };
                console.log({list: [vod]})
                return {list: [vod]};
            },
            searchContent: function (key, quick, pg) {
                let result = {
                    list: [],
                    limit: 12,
                    total: 0,
                    page: pg,
                    pagecount: 0
                };
                result = pageList(result);
                return result;
            }
        };
    })();
    $(document).ready(async function () {
        let result;
        try {
            result = await Promise.resolve(GmSpider[GMSpiderArgs.fName](...GMSpiderArgs.fArgs));
        } catch (e) {
            console.error("[missav] op failed", e);
            result = {list: []};
        }
        console.log(result);
        if (typeof GmSpiderInject !== 'undefined') {
            GmSpiderInject.SetSpiderResult(JSON.stringify(result));
        }
    });
})();