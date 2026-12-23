#!/usr/bin/perl
# Test code only (ticket 4422): a scripted agent for the approved image. It speaks the agents' protocol over its standard input and
# output, asks no model and needs no login. It has no JSON module, since the image has none for sure, so it reads only what it needs.
use strict;
use warnings;
$| = 1;
my $turns = 0;
sub say_line { print '{"jsonrpc":"2.0",', $_[0], "}\n" }
my $options = '"configOptions":[{"type":"select","id":"model","name":"Model","category":"model","currentValue":"scripted-one","options":[{"value":"scripted-one","name":"One"}]}]';
while (my $line = <STDIN>) {
  my ($id) = $line =~ /"id":("[^"]*"|\d+)/;
  my ($method) = $line =~ /"method":"([^"]*)"/;
  next unless defined $id && defined $method;
  if ($method eq "initialize") {
    say_line(qq("id":$id,"result":{"protocolVersion":1,"agentCapabilities":{"sessionCapabilities":{"resume":{}}}}));
  } elsif ($method eq "session/new") {
    say_line(qq("id":$id,"result":{"sessionId":"scripted",$options}));
  } elsif ($method eq "session/resume" || $method eq "session/set_config_option") {
    say_line(qq("id":$id,"result":{$options}));
  } elsif ($method eq "session/prompt") {
    # The answer names a file of the project's commit, so it can only come from inside this session's home.
    my $note = "no note";
    if (open my $file, "<", "note.txt") { $note = <$file>; chomp $note; }
    my ($asked) = $line =~ /"text":"((?:[^"\\]|\\.)*)"/;
    $asked = "" unless defined $asked;
    my $cost = 0.25 * ++$turns;
    say_line(qq("method":"session/update","params":{"sessionId":"scripted","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"You asked: $asked The note says: $note"}}}));
    say_line(qq("method":"session/update","params":{"sessionId":"scripted","update":{"sessionUpdate":"usage_update","used":1,"size":2,"cost":{"amount":$cost,"currency":"USD"}}}));
    say_line(qq("id":$id,"result":{"stopReason":"end_turn"}));
  } else {
    say_line(qq("id":$id,"error":{"code":-32601,"message":"no such method"}));
  }
}
