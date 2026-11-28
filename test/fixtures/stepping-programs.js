// Expected paths and values are worked out independently of the interpreter.
const step = (i, regs = {}, extra = {}) => ({ i, regs, ...extra });
const program = (name, instructions, steps, data = '') => ({
  name, instructions, steps,
  source: ` ORG $1000\n${instructions.map((s,i) => i === 0 ? `START ${s}` : /^(?:BAD|MATCH|SMALL|FINISH|LOOP|OUTER|INNER) /.test(s) ? s : ` ${s}`).join('\n')}\n${data ? `${data}\n` : ''} END START`,
});

export const steppingPrograms = [
  program('arithmetic', ['MOVEQ #12,D0','MOVEQ #5,D1','ADD.L D1,D0','SUBQ.L #3,D0','MULU.W #6,D0','DIVU.W #7,D0','SIMHALT'], [
    step(0,{D0:12}),step(1,{D1:5}),step(2,{D0:17}),step(3,{D0:14}),step(4,{D0:84}),step(5,{D0:12}),step(6),
  ]),
  program('sizes-and-flags', ['MOVE.L #$123456FF,D0','ADDQ.B #1,D0','MOVE.W #$7FFF,D1','ADDQ.W #1,D1','EXT.L D1','CLR.L D2','SIMHALT'], [
    step(0,{D0:0x123456ff}),step(1,{D0:0x12345600},{flags:{Z:1,C:1,X:1,N:0}}),step(2,{D1:0x7fff}),
    step(3,{D1:0x8000},{flags:{N:1,V:1,C:0,Z:0}}),step(4,{D1:0xffff8000}),step(5,{D2:0},{flags:{Z:1,N:0,V:0,C:0}}),step(6),
  ]),
  program('branches', ['MOVEQ #5,D0','CMP.W #5,D0','BNE BAD','BEQ MATCH','BAD MOVEQ #-1,D1','BRA FINISH','MATCH MOVEQ #42,D1','CMP.W #6,D0','BLT SMALL','MOVEQ #-2,D1','SMALL ADDQ.L #1,D1','FINISH SIMHALT'], [
    step(0,{D0:5}),step(1,{}, {flags:{Z:1}}),step(2),step(3),step(6,{D1:42}),step(7,{}, {flags:{N:1,Z:0}}),step(8),step(10,{D1:43}),step(11),
  ]),
  program('countdown-sum', ['MOVEQ #5,D0','MOVEQ #0,D1','LOOP ADD.W D0,D1','SUBQ.W #1,D0','BNE LOOP','SIMHALT'], [
    step(0,{D0:5}),step(1),...[5,4,3,2,1].flatMap((n,index)=>[step(2,{D1:[5,9,12,14,15][index]}),step(3,{D0:n-1}),step(4)]),step(5),
  ]),
  program('dbra-loop', ['MOVEQ #3,D0','MOVEQ #0,D1','LOOP ADDQ.W #2,D1','DBRA D0,LOOP','SIMHALT'], [
    step(0,{D0:3}),step(1),...[0,1,2,3].flatMap(i=>[step(2,{D1:(i+1)*2}),step(3,{D0:i===3?0xffff:2-i})]),step(4),
  ]),
  program('factorial', ['MOVEQ #5,D0','MOVEQ #1,D1','LOOP MULU.W D0,D1','SUBQ.W #1,D0','BNE LOOP','SIMHALT'], [
    step(0,{D0:5}),step(1,{D1:1}),...[5,4,3,2,1].flatMap((n,i)=>[step(2,{D1:[5,20,60,120,120][i]}),step(3,{D0:n-1}),step(4)]),step(5),
  ]),
  program('fibonacci', ['MOVEQ #0,D0','MOVEQ #1,D1','MOVEQ #5,D2','LOOP MOVE.L D1,D3','ADD.L D0,D1','MOVE.L D3,D0','DBRA D2,LOOP','SIMHALT'], [
    step(0),step(1,{D1:1}),step(2,{D2:5}),...[[1,1],[1,2],[2,3],[3,5],[5,8],[8,13]].flatMap(([old,next],i)=>[
      step(3,{D3:old}),step(4,{D1:next}),step(5,{D0:old}),step(6,{D2:i===5?0xffff:4-i}),
    ]),step(7),
  ]),
  program('array-sum', ['LEA VALUES,A0','MOVEQ #3,D0','MOVEQ #0,D1','LOOP ADD.W (A0)+,D1','DBRA D0,LOOP','SIMHALT'], [
    step(0,{A0:0x2000}),step(1,{D0:3}),step(2),...[3,8,15,24].flatMap((sum,i)=>[step(3,{A0:0x2002+i*2,D1:sum}),step(4,{D0:i===3?0xffff:2-i})]),step(5),
  ], ' ORG $2000\nVALUES DC.W 3,5,7,9'),
  program('memory-addressing', ['LEA VALUES,A0','MOVE.L (A0)+,D0','MOVE.W (A0),D1','MOVE.B #$5A,2(A0)','MOVEQ #2,D2','MOVE.B 0(A0,D2.W),D3','SUBQ.L #4,A0','MOVE.L D0,8(A0)','SIMHALT'], [
    step(0,{A0:0x2000}),step(1,{D0:0x11223344,A0:0x2004}),step(2,{D1:0x5566}),
    step(3,{}, {memory:{address:0x2004,bytes:[0x55,0x66,0x5a,0x88]}}),step(4,{D2:2}),step(5,{D3:0x5a}),step(6,{A0:0x2000}),
    step(7,{}, {memory:{address:0x2008,bytes:[0x11,0x22,0x33,0x44]}}),step(8),
  ], ' ORG $2000\nVALUES DC.L $11223344,$55667788\nBUFFER DS.L 1'),
  program('bit-operations', ['MOVEQ #$55,D0','LSL.W #1,D0','BSET #0,D0','BCLR #7,D0','BCHG #1,D0','ANDI.W #$0F,D0','ORI.W #$80,D0','EORI.W #$FF,D0','ROL.B #1,D0','SIMHALT'], [
    step(0,{D0:0x55}),step(1,{D0:0xaa}),step(2,{D0:0xab}),step(3,{D0:0x2b}),step(4,{D0:0x29}),step(5,{D0:9}),step(6,{D0:0x89}),step(7,{D0:0x76}),step(8,{D0:0xec}),step(9),
  ]),
  program('stack-save-restore', ['MOVE.L #$12345678,D0','MOVEQ #42,D1','MOVEM.L D0-D1,-(A7)','CLR.L D0','CLR.L D1','MOVEM.L (A7)+,D0-D1','MOVE.L D0,-(A7)','MOVE.L (A7)+,D2','SIMHALT'], [
    step(0,{D0:0x12345678}),step(1,{D1:42}),step(2,{A7:0xfffff8},{memory:{address:0xfffff8,bytes:[0x12,0x34,0x56,0x78,0,0,0,42]}}),
    step(3,{D0:0}),step(4,{D1:0}),step(5,{D0:0x12345678,D1:42,A7:0x1000000}),step(6,{A7:0xfffffc}),step(7,{D2:0x12345678,A7:0x1000000}),step(8),
  ]),
  program('nested-subroutines', ['MOVEQ #2,D0','BSR OUTER','SIMHALT','OUTER ADDQ.L #3,D0','JSR INNER','ADDQ.L #1,D0','RTS','INNER MULU.W #4,D0','RTS'], [
    step(0,{D0:2}),step(1,{A7:0xfffffc},{depth:1}),step(3,{D0:5},{depth:1}),step(4,{A7:0xfffff8},{depth:2}),step(7,{D0:20},{depth:2}),
    step(8,{A7:0xfffffc},{depth:1}),step(5,{D0:21},{depth:1}),step(6,{A7:0x1000000},{depth:0}),step(2),
  ]),
  program('text-output', ['LEA MESSAGE,A1','MOVEQ #14,D0','TRAP #15','MOVEQ #3,D0','MOVEQ #42,D1','TRAP #15','SIMHALT'], [
    step(0,{A1:0x2000}),step(1,{D0:14}),step(2,{}, {output:'Answer: '}),step(3,{D0:3}),step(4,{D1:42}),step(5,{}, {output:'Answer: 42'}),step(6),
  ], ' ORG $2000\nMESSAGE DC.B "Answer: ",0'),
  program('number-input', ['MOVEQ #4,D0','TRAP #15','ADDQ.L #1,D1','SIMHALT'], [
    step(0,{D0:4}),step(1,{D1:41},{input:'41'}),step(2,{D1:42}),step(3),
  ]),
];
