-- poe2-suite engine bridge.
-- Runs Path of Building PoE2 headless and answers JSON requests, one per line, on stdin.
-- Started by PobEngine.ts with the working directory set to PoB's src/ folder and
-- POE2_BRIDGE_RUNTIME pointing at PoB's runtime/lua (for dkjson, xml, base64).
--
-- Protocol: each request is a JSON object {id, method, params}. Each answer is one stdout
-- line "@@RPC " .. JSON {id, result} or {id, error}. Anything PoB prints goes to stderr.

local RPC_PREFIX = "@@RPC "
local realStdout = io.stdout
local stderr = io.stderr

local runtime = os.getenv("POE2_BRIDGE_RUNTIME") or "../runtime/lua"
package.path = runtime .. "/?.lua;" .. runtime .. "/?/init.lua;" .. package.path

-- Keep PoB's console output off the RPC channel.
print = function(...)
	local parts = { }
	for i = 1, select("#", ...) do parts[i] = tostring(select(i, ...)) end
	stderr:write(table.concat(parts, "\t"), "\n")
end

dofile("HeadlessWrapper.lua")
ConPrintf = function(fmt, ...) stderr:write(string.format(fmt, ...), "\n") end

local json = require("dkjson")

-- ---------------------------------------------------------------------------
-- Patch layer: our corrections on top of PoB's data, applied in memory only.
-- ---------------------------------------------------------------------------

local patchState = { extraMods = { }, applied = { }, originals = { } }

local DATA_ROOTS = {
	minions = function() return data.minions end,
	spectres = function() return data.spectres end,
	skills = function() return data.skills end,
	gems = function() return data.gems end,
}

local function walk(root, path, create)
	local node = root
	for i = 1, #path - 1 do
		local key = path[i]
		if type(node[key]) ~= "table" then
			if not create then return nil end
			node[key] = { }
		end
		node = node[key]
	end
	return node, path[#path]
end

-- JSON arrays are 1-based in Lua already; numeric strings in paths become numbers.
local function normalisePath(path)
	local out = { }
	for i, key in ipairs(path) do
		out[i] = tonumber(key) or key
	end
	return out
end

local function deepEqual(a, b)
	if type(a) ~= type(b) then return false end
	if type(a) ~= "table" then
		if type(a) == "number" then return math.abs(a - b) < 1e-9 end
		return a == b
	end
	for k, v in pairs(a) do if not deepEqual(v, b[k]) then return false end end
	for k in pairs(b) do if a[k] == nil then return false end end
	return true
end

local function restoreOriginals()
	for i = #patchState.originals, 1, -1 do
		local o = patchState.originals[i]
		o.parent[o.key] = o.value
	end
	patchState.originals = { }
	patchState.extraMods = { }
	patchState.applied = { }
end

local function applyChange(patchId, change)
	local report = { patch = patchId, op = change.op, status = "applied" }
	if change.op == "set" then
		local getRoot = DATA_ROOTS[change.root]
		if not getRoot then
			report.status = "error"; report.message = "unknown root " .. tostring(change.root); return report
		end
		local root = getRoot()[change.id]
		if not root then
			report.status = "missing"; report.message = change.root .. "." .. tostring(change.id) .. " not in PoB data"; return report
		end
		local parent, key = walk(root, normalisePath(change.path), true)
		local current = parent[key]
		report.before = current
		if deepEqual(current, change.value) then
			-- PoB already has this value: the patch can be dropped.
			report.status = "upstream"
			return report
		end
		if change.expect ~= nil and not deepEqual(current, change.expect) then
			-- PoB changed this value to something we did not expect: ours may be stale.
			report.status = "conflict"
			report.message = "expected " .. json.encode(change.expect) .. ", PoB has " .. json.encode(current)
			return report
		end
		table.insert(patchState.originals, { parent = parent, key = key, value = current })
		parent[key] = change.value
		return report
	elseif change.op == "mod" then
		local modList, extra = modLib.parseMod(change.line)
		if not modList or extra then
			report.status = "error"
			report.message = "PoB cannot parse: " .. change.line .. (extra and (" (left over: " .. tostring(extra) .. ")") or "")
			return report
		end
		for _, mod in ipairs(modList) do
			mod.source = "Patch:" .. patchId
			table.insert(patchState.extraMods, mod)
		end
		return report
	end
	report.status = "error"; report.message = "unknown op " .. tostring(change.op)
	return report
end

local function applyPatches(patches)
	restoreOriginals()
	local reports = { }
	for _, patch in ipairs(patches or { }) do
		for _, change in ipairs(patch.changes or { }) do
			table.insert(reports, applyChange(patch.id, change))
		end
		table.insert(patchState.applied, patch.id)
	end
	if wipeGlobalCache then wipeGlobalCache() end
	return reports
end

-- Extra mods from patches go into every calc environment PoB builds.
local function hookInitEnv()
	local calcs = build and build.calcsTab and build.calcsTab.calcs
	if not calcs or calcs.__poe2Hooked then return end
	local initEnv = calcs.initEnv
	calcs.initEnv = function(...)
		local results = { initEnv(...) }
		local env = results[1]
		if env and env.modDB and not env.modDB.__poe2Patched and #patchState.extraMods > 0 then
			env.modDB.__poe2Patched = true
			env.modDB:AddList(patchState.extraMods)
		end
		return unpack(results)
	end
	calcs.__poe2Hooked = true
end

-- ---------------------------------------------------------------------------
-- Reading results
-- ---------------------------------------------------------------------------

-- Copy the plain numbers, strings and booleans of an output table (no nested tables).
local function scalars(tbl)
	local out = { }
	for k, v in pairs(tbl or { }) do
		local t = type(v)
		if type(k) == "string" and (t == "number" or t == "string" or t == "boolean") then
			if t ~= "number" or (v == v and v ~= math.huge and v ~= -math.huge) then
				out[k] = v
			end
		end
	end
	return out
end

local function recalc()
	hookInitEnv()
	build.buildFlag = true
	runCallback("OnFrame")
	build.calcsTab:BuildOutput()
end

local function summary()
	local out = build.calcsTab.mainOutput or { }
	return {
		className = build.spec and build.spec.curClassName,
		ascendancy = build.spec and build.spec.curAscendClassName,
		level = build.characterLevel,
		mainSocketGroup = build.mainSocketGroup,
		player = scalars(out),
	}
end

local function gemNames(group)
	local names = { }
	for _, gem in ipairs(group.gemList or { }) do
		table.insert(names, gem.nameSpec or (gem.gemData and gem.gemData.name) or "?")
	end
	return names
end

-- Every minion skill in the build, every minion type it can summon and every skill that
-- minion has, each calculated as the main skill. PoB's UI only ever shows one of these.
local function minions()
	local groups = build.skillsTab.socketGroupList
	local savedMain = build.mainSocketGroup
	local results = { }

	for groupIndex, group in ipairs(groups) do
		if group.enabled ~= false then
			local savedActive = group.mainActiveSkill
			local skillCount = #(group.displaySkillList or { })
			for activeIndex = 1, skillCount do
				build.mainSocketGroup = groupIndex
				group.mainActiveSkill = activeIndex
				recalc()
				local env = build.calcsTab.mainEnv
				local activeSkill = env.player.mainSkill
				if activeSkill and activeSkill.minion and env.minion then
					local srcInstance = activeSkill.activeEffect.srcInstance
					local savedMinionSkill = srcInstance.skillMinionSkill
					local minionSkillCount = #(env.minion.activeSkillList or { })
					local calcs = build.calcsTab.calcs
					local count = calcs.getActiveSkillCount and calcs.getActiveSkillCount(activeSkill) or 1
					local limitName = env.minion.minionData.limit
					for minionSkillIndex = 1, math.max(minionSkillCount, 1) do
						srcInstance.skillMinionSkill = minionSkillIndex
						recalc()
						env = build.calcsTab.mainEnv
						local minion = env.minion
						local playerOut = env.player.output
						local minionSkill = minion and minion.mainSkill
						if minion then
							table.insert(results, {
								groupIndex = groupIndex,
								groupLabel = group.label,
								gems = gemNames(group),
								summonSkill = env.player.mainSkill.activeEffect.grantedEffect.name,
								minionId = srcInstance.skillMinion or minion.minionData.id,
								minionName = minion.minionData.name,
								minionSkill = minionSkill and minionSkill.activeEffect.grantedEffect.name or nil,
								minionSkillIndex = minionSkillIndex,
								level = minion.level,
								activeLimit = limitName and playerOut[limitName] or playerOut.ActiveMinionLimit,
								activeLimitName = limitName,
								skillCount = count,
								output = scalars(minion.output),
								mainHand = scalars(minion.output.MainHand),
								offHand = scalars(minion.output.OffHand),
							})
						end
					end
					srcInstance.skillMinionSkill = savedMinionSkill
				end
			end
			group.mainActiveSkill = savedActive
		end
	end

	build.mainSocketGroup = savedMain
	recalc()
	return results
end

-- ---------------------------------------------------------------------------
-- Request loop
-- ---------------------------------------------------------------------------

local methods = { }

function methods.ping()
	return { ok = true, pobVersion = launch and launch.versionNumber or nil }
end

function methods.loadBuildXml(params)
	loadBuildFromXML(params.xml, params.name or "build")
	recalc()
	return summary()
end

function methods.applyPatches(params)
	local reports = applyPatches(params.patches)
	if build and build.calcsTab then pcall(recalc) end
	return { reports = reports, applied = patchState.applied }
end

function methods.summary()
	recalc()
	return summary()
end

function methods.minions()
	return { minions = minions() }
end

function methods.newBuild()
	newBuild()
	recalc()
	return summary()
end

-- Add a socket group by gem ids, like PoB's own specs do. Lets the planner try a minion gem
-- without a whole build. params.gems = { { gemId = "...", level = 20, quality = 0 } }
function methods.addSocketGroup(params)
	local gemList = { }
	for _, g in ipairs(params.gems or { }) do
		table.insert(gemList, {
			gemId = g.gemId, level = g.level or 20, quality = g.quality or 0,
			enabled = true, count = g.count or 1, enableGlobal1 = true, enableGlobal2 = true,
		})
	end
	local group = { enabled = true, label = params.label, gemList = gemList }
	table.insert(build.skillsTab.socketGroupList, group)
	build.skillsTab:ProcessSocketGroup(group)
	build.mainSocketGroup = #build.skillsTab.socketGroupList
	group.mainActiveSkill = 1
	group.mainActiveSkillCalcs = 1
	build.modFlag = true
	recalc()
	return { groupIndex = build.mainSocketGroup }
end

-- Every gem that summons minions, so a UI can offer them without hard-coding names.
function methods.minionGems()
	local out = { }
	for gemId, gem in pairs(data.gems) do
		local effect = gem.grantedEffect
		if effect and effect.minionList and not effect.support then
			local list = { }
			for _, id in ipairs(effect.minionList) do table.insert(list, id) end
			table.insert(out, { gemId = gemId, name = gem.name, minions = list })
		end
	end
	table.sort(out, function(a, b) return (a.name or "") < (b.name or "") end)
	return out
end

function methods.minionData(params)
	local m = data.minions[params.id] or data.spectres[params.id]
	if not m then return nil end
	return scalars(m)
end

local function answer(id, result, err)
	local payload = { id = id }
	if err then payload.error = tostring(err) else payload.result = result end
	realStdout:write(RPC_PREFIX, json.encode(payload, { exception = function() return "null" end }), "\n")
	realStdout:flush()
end

answer(0, { ready = true })

for line in io.stdin:lines() do
	if line ~= "" then
		local req, _, decodeErr = json.decode(line)
		if not req then
			answer(nil, nil, "bad json: " .. tostring(decodeErr))
		else
			local fn = methods[req.method]
			if not fn then
				answer(req.id, nil, "unknown method " .. tostring(req.method))
			else
				local ok, result = xpcall(function() return fn(req.params or { }) end, debug.traceback)
				if ok then answer(req.id, result) else answer(req.id, nil, result) end
			end
		end
	end
end
