/**
 * The added worker keys plus every open detail they do not already stand for.
 * A provisional `…:child` row is the same worker as one added call which has no
 * child bound yet: one of its own role, or any role while it is still unnamed.
 */
export function mergeActiveWorkers(added, details) {
    const ids = new Set(added);
    const open = details.filter((detail) => detail.status === "running" || detail.status === "stalled");
    const children = new Set([...ids].flatMap((id) => id.split(/[:#]/)));
    const unbound = new Map();
    for (const { id, roleId, childSessionID } of open) {
        if (!ids.has(id))
            continue;
        if (childSessionID)
            children.add(childSessionID);
        else
            unbound.set(roleId, (unbound.get(roleId) ?? 0) + 1);
    }
    const provisional = [];
    for (const detail of open) {
        const { id, childSessionID } = detail;
        if (ids.has(id) || (childSessionID && children.has(childSessionID)))
            continue;
        if (childSessionID)
            children.add(childSessionID);
        if (childSessionID && id.endsWith(`:${childSessionID}`))
            provisional.push(detail);
        else
            ids.add(id);
    }
    // Named rows claim their own role first; unnamed ones take whatever calls remain.
    const anonymous = [];
    for (const { id, roleId } of provisional) {
        const waiting = unbound.get(roleId) ?? 0;
        if (roleId === "subagent")
            anonymous.push(id);
        else if (waiting > 0)
            unbound.set(roleId, waiting - 1);
        else
            ids.add(id);
    }
    const remaining = [...unbound.values()].reduce((total, count) => total + count, 0);
    for (const id of anonymous.slice(remaining))
        ids.add(id);
    return [...ids].sort();
}
//# sourceMappingURL=active-workers.js.map