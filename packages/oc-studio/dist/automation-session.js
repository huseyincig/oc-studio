/** Host automation runs are not studio work, so no studio pool or lease tracks them. */
export function isAutomationSessionID(sessionID) {
    return typeof sessionID === "string" && sessionID.startsWith("ses_aut_");
}
//# sourceMappingURL=automation-session.js.map