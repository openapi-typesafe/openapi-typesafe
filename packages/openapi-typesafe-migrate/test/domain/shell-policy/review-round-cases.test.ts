import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";

/**
 * The cases of review round 1 of ADR-048 step 2, from repros the reviewer ran in bash 5. Each
 * expects what bash runs: a command that bash runs is renamed, or gets a step when the tool
 * cannot name it, and text that bash keeps literal changes nothing.
 */

const GENERATOR = "npx openapi-typescript a.yaml -it";
const RENAMED = ["command-renamed", "flag-renamed"];

/** The kinds of the changes and then of the steps of a shell script. */
function kindsOf(text: string): string[] {
  const found = scriptFindings(text.replaceAll("@G", GENERATOR), () => "gen.sh");
  return [...found.changes.map(({ kind }) => kind), ...found.manualSteps.map(({ kind }) => kind)];
}

describe("scriptFindings on the expansions of a shell outside a nested script", () => {
  // The shell outside expands ${V}, $(…) and backquotes before the shell inside takes its
  // quotes off: the name is glued to a value the tool does not know, so it gets a step.
  it.for([
    [`cat <<EOF | sh\nnpx 'openapi-typescript\${V}' a.yaml -it\nEOF\n`, ["old-name-in-command"]],
    ["cat <<EOF | sh\nnpx 'openapi-typescript$V' a.yaml -it\nEOF\n", ["old-name-in-command"]],
    ['cat <<EOF | sh\nnpx "openapi-typescript\\$V" a.yaml -it\nEOF\n', ["old-name-in-command"]],
    ["cat <<EOF | sh\nnpx 'openapi-typescript' a.yaml -it\nEOF\n", RENAMED],
    ["cat <<EOF | sh\nnpx 'openapi-'typescript a.yaml -it\nEOF\n", ["old-name-in-command"]],
    ["cat <<EOF | sh\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n", ["old-name-in-command"]],
    ["cat <<EOF | sh\nnpx openapi-typescript$(true) a.yaml -it\nEOF\n", ["old-name-in-command"]],
    [`cat <<'EOF' | sh\nnpx 'openapi-typescript\${V}' a.yaml -it\nEOF\n`, []],
    [`sh <<EOF\nnpx 'openapi-typescript\${V}' a.yaml -it\nEOF\n`, ["old-name-in-command"]],
    ['bash <<EOF\nnpx "openapi-typescript`true`" a.yaml -it\nEOF\n', ["old-name-in-command"]],
    [`sh -c "npx 'openapi-typescript\${V}' a.yaml -it"\n`, ["old-name-in-command"]],
    ["sh -c \"npx 'openapi-typescript$(true)' a.yaml -it\"\n", ["old-name-in-command"]],
    [`eval "npx 'openapi-typescript\${V}' a.yaml -it"\n`, ["old-name-in-command"]],
    [`x="npx 'openapi-typescript\${V}' a.yaml -it"; eval "$x"\n`, ["old-name-in-command"]],
  ] as const)("decides %j as bash runs it", ([text, kinds]) => {
    expect(kindsOf(text)).toEqual(kinds);
  });
});

describe("scriptFindings on every expansion that bash evaluates", () => {
  it.for([
    ["(( $(@G | wc -l) > 0 ))\n", RENAMED],
    ["(( x = $(@G) ))\n", RENAMED],
    ["((x=`@G`))\n", RENAMED],
    ["echo $(( $(@G) + 1 ))\n", RENAMED],
    ["for (( i=$(@G); i<1; i++ )); do :; done\n", RENAMED],
    ["while (( $(@G) )); do break; done\n", RENAMED],
    ["if (( $(@G) )); then :; fi\n", RENAMED],
    ["a[$(@G)]=1\n", RENAMED],
    [`echo \${a[$(@G)]}\n`, RENAMED],
    ["[[ -n $(@G) ]]\n", RENAMED],
    ["[[ x == $(@G) ]] || true\n", RENAMED],
    ["select x in a; do @G; break; done <<< 1\n", RENAMED],
    ["select x; do @G; break; done <<< 1\n", RENAMED],
    ["select x in $(@G); do break; done <<< 1\n", RENAMED],
    ["time { @G; }\n", RENAMED],
    ["time ( @G )\n", RENAMED],
    ["! { @G; }\n", RENAMED],
    ["time ! @G\n", RENAMED],
    ["coproc @G\nwait\n", RENAMED],
    ["coproc { @G; }\nwait\n", RENAMED],
    ["f() { @G; } > /dev/null\nf\n", RENAMED],
    ["f() if true; then @G; fi\nf\n", RENAMED],
    ["f() while true; do @G; break; done\nf\n", RENAMED],
    ["function f() { @G; }; f\n", RENAMED],
    ["function f ( @G ); f\n", RENAMED],
    ["@G <<EOF\nbody\nEOF\n", RENAMED],
    ["cat <<A <<B; @G\na\nA\nb\nB\n", RENAMED],
    ["cat <<-EOF\n\tnpx x\n\tEOF\n@G\n", RENAMED],
    ["cat <<EOF; @G\n$(echo x)\nEOF\n", RENAMED],
    ["echo $(cat <<EOF\nx\nEOF\n); @G\n", RENAMED],
    ["cat <<EOF\n$(@G)\nEOF\n", RENAMED],
    ["cat <<'EOF'\n$(@G)\nEOF\n", []],
    ["cat <<\\EOF\n$(@G)\nEOF\n", []],
    ["exec 3< <(@G); cat <&3\n", RENAMED],
    ["diff <(@G) /dev/null\n", RENAMED],
    ["@G > >(cat)\n", RENAMED],
    ["echo a\\\n; @G\n", RENAMED],
    ["if true\nthen @G\nfi\n", RENAMED],
    [
      "if true; then :; elif @G; then :; else npx openapi-typescript b.yaml -it; fi\n",
      ["command-renamed", "flag-renamed", "command-renamed", "flag-renamed"],
    ],
    ["case x in\n  x|y)\n    @G\n    ;;\nesac\n", RENAMED],
    ["case x in esac) :;; x) @G;; esac\n", ["old-name-in-command"]],
    ["case x in in) :;; x) @G;; esac\n", RENAMED],
    ["case x in\nx) @G\nesac\n", RENAMED],
    ["echo }; @G\n", RENAMED],
    ["echo {; @G\n", RENAMED],
    ["{ echo }; }; @G\n", RENAMED],
    ["echo done; for x in done; do @G; done\n", RENAMED],
    ["for x in a b\ndo\n  @G\ndone\n", RENAMED],
    ["for x do @G; done\n", RENAMED],
    ["until false; do @G; break; done\n", RENAMED],
    ["@G;;\n", ["old-name-in-command"]],
    ["@G &&\n  echo ok\n", RENAMED],
    ["echo ok ||\n  @G\n", RENAMED],
    ["echo ok |\n  @G\n", RENAMED],
    ["[ -f x ] || @G\n", RENAMED],
    ["test -f x || @G\n", RENAMED],
    ["declare -a A=(1 2); @G\n", RENAMED],
    ["local x=$(@G)\n", RENAMED],
    ["export X=$(@G)\n", RENAMED],
    ["readonly GEN='npx openapi-typescript'; $GEN a.yaml -it\n", RENAMED],
    ["trap '@G' EXIT\n", RENAMED],
    // No use in the text: the words of uses elsewhere reach the generator (caller-arguments.ts).
    ["alias gen='npx openapi-typescript'\n", ["command-renamed", "caller-arguments"]],
    [`echo "\${x/a/$(@G)}"\n`, RENAMED],
    [`echo \${#x}; @G\n`, RENAMED],
    [`echo \${x#\\}}; @G\n`, RENAMED],
    [`echo "\${x:-"}"}"; @G\n`, RENAMED],
    ["echo $'it\\'s'; @G\n", RENAMED],
    ['echo "a\\"b"; @G\n', RENAMED],
  ] as const)("decides %j as bash runs it", ([text, kinds]) => {
    expect(kindsOf(text)).toEqual(kinds);
  });
});
