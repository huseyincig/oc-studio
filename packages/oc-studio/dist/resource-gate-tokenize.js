/** Words of each simple command, split on unquoted shell operators. */
export function simpleCommands(source) {
    const commands = [];
    let words = [];
    let word;
    let quote = "";
    const add = (text) => {
        word = (word ?? "") + text;
    };
    const endWord = () => {
        if (word !== undefined)
            words.push(word);
        word = undefined;
    };
    const endCommand = () => {
        endWord();
        if (words.length > 0)
            commands.push(words);
        words = [];
    };
    for (let index = 0; index < source.length; index += 1) {
        const char = source[index];
        const next = source[index + 1] ?? "";
        // A backslash before anything else is kept, so Windows paths survive.
        const escapes = char === "\\" && (quote ? '"\\$`\n' : " \t\"'\\;&|()$\n").includes(next) && next !== "";
        if (escapes && quote !== "'") {
            if (next !== "\n")
                add(next);
            index += 1;
        }
        else if (quote) {
            if (char === quote)
                quote = "";
            else
                add(char);
        }
        else if (char === '"' || char === "'") {
            quote = char;
            add("");
        }
        else if (char === " " || char === "\t" || char === "\r") {
            endWord();
        }
        else if (char === "#" && word === undefined) {
            while (index + 1 < source.length && source[index + 1] !== "\n")
                index += 1;
        }
        else if (char === "&" && (source[index - 1] === ">" || next === ">")) {
            add(char);
        }
        else if (";|&()\n".includes(char)) {
            endCommand();
        }
        else {
            add(char);
        }
    }
    endCommand();
    return commands;
}
//# sourceMappingURL=resource-gate-tokenize.js.map