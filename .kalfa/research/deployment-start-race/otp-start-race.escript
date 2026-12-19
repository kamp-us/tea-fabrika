%%! +S 2:2 -noshell
%% Run with "escript otp-start-race.escript" using Erlang/OTP 29.2.
%% Add the argument "default" to try the default purge settings.
%% One child exits normally on purpose. Expect a SUPERVISOR REPORT.
%% A single local VM, no network. Builds two temporary copies of a small app.
%% This uses the application upgrade API. It does not perform a node release.
-mode(compile).
main(Args) ->
    Update = case Args of
        [] -> {update, race_worker, {advanced, []}, soft_purge, soft_purge, []};
        ["default"] -> {update, race_worker, {advanced, []}}
    end,
    Tmp = filename:absname(os:getenv("TMPDIR", ".")),
    Base = filename:join(Tmp, "otp-start-race-" ++ os:getpid() ++ "-" ++
                         integer_to_list(erlang:system_time(nanosecond))),
    ok = file:make_dir(Base),
    try trial(Base,Update)
    after ok = file:del_dir_r(Base)
    end.

trial(Base,Update) ->
    A = build(Base, "1", a),
    B = build(Base, "2", b),
    write_term(filename:join([B,"ebin","race_demo.appup"]), {"2",[{"1",[Update]}],[]}),
    true = code:add_patha(filename:join(A,"ebin")),
    ok = application:start(race_demo),
    {ok,Before} = race_demo:add(before),
    {ok,X} = race_demo:add(x),
    {ok,Y} = race_demo:add(y),
    {a,a,a,0} = gen_server:call(Before, inspect),
    {ok,"2",Script} = release_handler:upgrade_script(race_demo, B),
    io:format("OTP ~s, generated script ~p~n", [erlang:system_info(otp_release), Script]),
    %% Hold two callbacks open so the upgrader waits. Detect the actual
    %% suspend messages in their mailboxes rather than guessing a delay.
    hold(X), hold(Y),
    Parent = self(),
    spawn_link(fun() -> Parent ! {upgrade,release_handler:upgrade_app(race_demo,B)} end),
    Deadline = erlang:monotonic_time(millisecond) + 3000,
    Gates = [{x,X},{y,Y}],
    {Child,First} = await_suspend(Gates, Deadline),
    [Second={_,Gate}] = lists:keydelete(Child, 1, Gates),
    %% Have the first worker finish its callback by stopping normally.
    %% A permanent child is automatically restarted, even on a normal exit.
    First ! stop_now,
    Second = await_suspend([Second], Deadline),
    Replaced = await_replacement(Child,First,Deadline),
    {a,a,a,0} = gen_server:call(Replaced, inspect),
    %% The supervisor has already been enumerated. It still accepts new work.
    {ok,During} = race_demo:add(during),
    {a,a,a,0} = gen_server:call(During, inspect),
    Gate ! continue,
    receive {upgrade, Result} -> io:format("Upgrade ~p~n",[Result]), {ok,_} = Result
    after 7000 -> error(upgrade_timeout)
    end,
    {ok,Later} = race_demo:add(later),
    Rows = [{Label,gen_server:call(Pid, inspect)} ||
            {Label,Pid} <- [{before,Before},{during,During},
                              {restarted,Replaced},{gate,Gate},{later,Later}]],
    io:format("Worker       {initial_code, current_callback, state_format, conversions}~n",[]),
    [io:format("~-12s ~p~n",[atom_to_list(L),R]) || {L,R} <- Rows],
    [{before,{a,b,b,1}},{during,{a,b,a,0}},{restarted,{a,b,a,0}},
     {gate,{a,b,b,1}},{later,{b,b,b,0}}] = Rows,
    ok = application:stop(race_demo).

hold(Pid) ->
    gen_server:cast(Pid, {hold,self()}),
    receive holding -> ok after 5000 -> error(gate_did_not_start) end.

await_suspend(Gates,Deadline) ->
    case lists:search(fun({_,Pid}) ->
            {messages,Messages} = process_info(Pid,messages),
            lists:any(fun({system,_,suspend}) -> true; (_) -> false end,Messages)
        end,Gates) of
        {value,Gate} -> Gate;
        false -> wait(Deadline), await_suspend(Gates,Deadline)
    end.

await_replacement(Name,Original,Deadline) ->
    case lists:keyfind(Name,1,supervisor:which_children(race_sup)) of
        {Name,Pid,worker,_} when is_pid(Pid), Pid =/= Original -> Pid;
        _ -> wait(Deadline), await_replacement(Name,Original,Deadline)
    end.

wait(Deadline) ->
    case erlang:monotonic_time(millisecond) < Deadline of
        true -> timer:sleep(1);
        false -> error(did_not_observe_expected_state)
    end.

write_term(Path,Term) -> ok = file:write_file(Path,io_lib:format("~p.~n",[Term])).

build(Base,Vsn,Version) ->
    Dir = filename:join(Base,"race_demo-" ++ Vsn),
    Ebin = filename:join(Dir,"ebin"),
    ok = filelib:ensure_dir(filename:join(Ebin,"race_demo.app")),
    write_term(filename:join(Ebin,"race_demo.app"),
        {application,race_demo,[{description,"Release start test"},{vsn,Vsn},
            {modules,[race_demo,race_worker]}, {registered,[race_sup]},
            {applications,[kernel,stdlib]}, {mod,{race_demo,[]}}]}),
    compile_src(Dir,Ebin,race_demo,"""
        -module(race_demo).
        -export([start/2,stop/1,init/1,add/1]).
        start(_,_) -> supervisor:start_link({local,race_sup},?MODULE,[]).
        stop(_) -> ok.
        init([]) -> {ok,{#{strategy => one_for_one},[]}}.
        add(Name) ->
            supervisor:start_child(race_sup,#{id => Name, modules => [race_worker],
                start => {gen_server,start_link,[race_worker,[],[]]}}).
        """),
    compile_src(Dir,Ebin,race_worker,io_lib:format("""
        -module(race_worker).
        -behaviour(gen_server).
        -vsn(~p).
        -define(V,~p).
        -export([init/1,handle_call/3,handle_cast/2,code_change/3]).
        init([]) -> {ok,{?V,?V,0}}.
        handle_call(inspect,_,S={Started,Format,Conversions}) ->
            {reply,{Started,?V,Format,Conversions},S}.
        handle_cast({hold,Pid},S) ->
            Pid ! holding,
            receive
                continue -> {noreply,S};
                stop_now -> {stop,normal,S}
            end.
        code_change(_, {Started,_,Count}, _) -> {ok,{Started,?V,Count+1}}.
        """,[Version,Version])),
    Dir.

compile_src(Dir,Ebin,Name,Source) ->
    Path = filename:join(Dir,atom_to_list(Name) ++ ".erl"),
    ok = file:write_file(Path,Source),
    {ok,Name} = compile:file(Path,[report,{outdir,Ebin}]).
