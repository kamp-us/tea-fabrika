{
  function span(location) {
    return [location.start.offset, location.end.offset];
  }
}

Line = H body:Statement H { return body; }
Step = H body:StartCall H { return body; }
Script = rows:(H row:Statement? H Newline { return row; })* last:(H row:Statement H { return row; })? H { return [...rows.filter(row => row !== null), ...(last ? [last] : [])]; }
Statement = Post / Comment / BringIn / Edge / TypedInput / StartCall

StartCall = program:Name args:(Gap arg:Argument { return arg; })* bindings:(Gap clause:Bindings { return clause; })? actor:(Gap clause:Naming { return clause; })? { return { kind: "call", program, arguments: args, bindings, actor, span: span(location()) }; }
TypedInput = actor:Actor Gap input:Name args:(Gap arg:Argument { return arg; })* { return { kind: "input", actor, input, arguments: args, span: span(location()) }; }
Argument = "--" name:Name Gap value:Value { return { name, value, span: span(location()) }; }
Value = Quoted / Actor / Variable / Bare
Bindings = "with" Gap "{" H first:Binding rest:(H "," H binding:Binding { return binding; })* H "}" { return [first, ...rest]; }
Binding = role:Name H ":" H actor:Actor { return { role, actor, span: span(location()) }; }
Naming = "as" Gap name:Name { return name; }

BringIn = "from" Gap room:Room Gap "use" Gap names:Names { return { kind: "import", room, names, span: span(location()) }; }
        / "use" Gap actor:Actor { return { kind: "requirement", actor, span: span(location()) }; }
        / "use" Gap names:Names { return { kind: "import", room: null, names, span: span(location()) }; }
Names = first:Name rest:(H "," H item:Name { return item; })* { return [first, ...rest]; }
Room = raw:$("." / ("~"? "/" (Segment ("/" Segment)*)?)) { return { raw, span: span(location()) }; }
Segment = [a-zA-Z0-9_.-]+

Edge = event:Event H "->" H destination:Destination mappings:(Gap map:Mappings { return map; })? cap:(Gap value:Cap { return value; })? { return { kind: "edge", event, destination, mappings, cap, span: span(location()) }; }
Event = actor:Actor H ":" H event:Name { return { actor, event, span: span(location()) }; }
Destination = "?" H "->" H input:Input { return { kind: "question", input, span: span(location()) }; }
            / Input
            / name:Name final:"!"? { return { kind: "output", name, final: final !== null, span: span(location()) }; }
Input = actor:Actor "." name:Name { return { kind: "inputTarget", actor, name, span: span(location()) }; }
Mappings = "{" H first:Mapping rest:(H "," H mapping:Mapping { return mapping; })* H "}" { return [first, ...rest]; }
Mapping = target:Name H ":" H source:Name { return { target, source, span: span(location()) }; }
Cap = "max" Gap raw:$([0-9]+) refill:(Gap "per" Gap event:Event { return event; })? fallback:(Continuation "then" H "->" H destination:Destination { return destination; })? { return { raw, refill, fallback, span: span(location()) }; }
Continuation = H Newline H / Gap

Quoted = '"' pieces:QuotedChar* ClosingQuote { return { kind: "quoted", raw: text(), value: pieces.map(piece=>piece.raw).join(""), origins: pieces.flatMap(piece=>Array.from({length:piece.raw.length},()=>piece.span)), span: span(location()) }; }
QuotedChar = "\\" escape:['"\\] { return { raw: escape, span: span(location()) }; }
           / raw:(!["\\\r\n] value:. { return value; }) { return { raw, span: span(location()) }; }
ClosingQuote "closing quote" = '"'
Bare = raw:$(!"--" (!"->" ![ \t\r\n"{},!?;|&] .)+) { return { kind: "bare", raw, span: span(location()) }; }
Variable = "$" name:Name { return { kind: "variable", name, span: span(location()) }; }
Actor = "@" raw:$([a-z][a-z0-9_/-]*) { return { kind: "actor", raw, span: span(location()) }; }
Name = raw:$([a-z][a-z0-9_-]*) { return { raw, span: span(location()) }; }
Post = "#" raw:$([^\r\n]*) { return { kind: "post", raw, span: span(location()) }; }
Comment = "//" raw:$([^\r\n]*) { return { kind: "comment", raw, span: span(location()) }; }
H = [ \t]*
Gap "space" = [ \t]+
Newline = "\r\n" / "\n"
