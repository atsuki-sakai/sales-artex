import test from 'node:test';
import assert from 'node:assert/strict';
import {Interruption} from './interruption.mjs';

function fixture() {
  const playback = [];
  let interruptions = 0;
  const gate = new Interruption({
    setPlayback:enabled => playback.push(enabled),
    onInterrupt:() => { interruptions++; },
  });
  function sound(from, to, micActive, remoteActive, voiced = micActive) {
    for (let now = from; now <= to; now += 20)
      gate.observe({micActive, voiced, remoteActive}, now);
  }
  return {gate, playback, sound, count:() => interruptions};
}

test('長いAI発話に割り込み、元の音声が止まり人が言い終わるまで再生を抑える', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 680, true, true);
  assert.deepEqual(f.playback,[false]);
  assert.equal(f.count(),1);
  f.sound(700, 1140, true, false);
  assert.equal(f.gate.suppressed,true);
  f.sound(1160, 1420, false, false);
  assert.deepEqual(f.playback,[false,true]);
  f.sound(1440, 1640, false, true);
  assert.equal(f.count(),1);
  f.sound(1660, 2100, true, true);
  assert.equal(f.count(),2);
});

test('クリックや無声音だけでは止めず、スピーカーを止めて消えたエコーでは会話を中断しない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 280, true, true);
  f.sound(300, 600, false, true);
  f.sound(620, 900, true, true, false);
  assert.deepEqual(f.playback,[]);
  f.sound(920, 1040, true, true);
  f.sound(1060, 1440, false, true);
  assert.deepEqual(f.playback,[false,true]);
  assert.equal(f.count(),0);
});

test('AIの文節間と利用者の音節間で判定をやり直さず、続きのAI音声を再生しない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 260, true, true);
  f.sound(280, 380, false, false);
  f.sound(400, 560, true, false);
  assert.deepEqual(f.playback,[false]);
  f.sound(580, 820, true, false);
  f.sound(840, 1200, true, true);
  assert.deepEqual(f.playback,[false]);
  assert.equal(f.count(),1);
});

test('普通の交代と、顧客発話中の単発の受信音は割り込みとして扱わない', () => {
  const f = fixture();
  f.sound(0, 300, false, true);
  f.sound(320, 800, true, false);
  f.sound(820, 820, true, true);
  f.sound(840, 1100, true, false);
  f.sound(1120, 1500, false, true);
  assert.deepEqual(f.playback,[]);
  assert.equal(f.count(),0);
});

test('長い顧客発話の語尾と新しいAI回答が40〜60ms重なっても消音しない', () => {
  for (const overlap of [40, 60]) {
    const f = fixture();
    f.sound(0, 1000, true, false);
    f.sound(1020, 1000 + overlap, true, true);
    f.sound(1020 + overlap, 1900, false, true);
    assert.deepEqual(f.playback, []);
    assert.equal(f.count(), 0);
  }
});

test('顧客が先に話し、AIが重なった後も発言を続けたら再生を止める', () => {
  const f = fixture();
  f.sound(0, 1000, true, false);
  f.sound(1020, 1080, true, true);
  assert.deepEqual(f.playback, []);
  f.sound(1100, 1260, true, true);
  assert.deepEqual(f.playback, [false]);
  f.sound(1280, 1440, true, true);
  assert.equal(f.count(), 1);
});

test('受信が無音にならない場合と端末の計測が休止した場合にも新しい応答が永久に消音されない', () => {
  for (const suspended of [true, false]) {
    const f = fixture();
    f.sound(0, 600, true, true);
    if (!suspended) f.sound(620, 2260, false, true);
    f.gate.tick(2260);
    assert.deepEqual(f.playback,[false,true]);
    assert.equal(f.count(),1);
  }
});

test('Web Audioが使えない端末では同時刻の字幕で割り込み、遅延・再送分では止めない', () => {
  const f = fixture();
  f.gate.transcript(false,800,1200,1300);
  f.gate.transcript(true,350,650,1400);
  f.gate.transcript(true,1000,1400,1500);
  f.gate.transcript(true,1200,1500,1600);
  assert.deepEqual(f.playback,[false]);
  f.gate.tick(3200);
  f.gate.transcript(false,2000,2400,3250);
  f.gate.transcript(true,1000,1400,3300);
  f.gate.transcript(true,2050,2350,4100);
  assert.deepEqual(f.playback,[false,true]);
  assert.equal(f.count(),1);
});

test('字幕がなくても約220msの継続音声で再生を止め、消音後にも声が続いたら中断を確定する', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 440, true, true);
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 0);
  f.sound(460, 620, true, true);
  assert.equal(f.count(), 1);
});

test('旧音声が静まった後、相手が言い終えて120msで届く新しい回答の頭を再生する', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 600, true, true);
  f.sound(620, 1100, true, false);
  f.sound(1120, 1200, false, false);
  assert.deepEqual(f.playback, [false]);
  f.sound(1220, 1220, false, true);
  assert.deepEqual(f.playback, [false, true]);
  assert.equal(f.count(), 1);
});

test('相手がまだ話している間に再開した前の説明を、息継ぎで開き直さない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 600, true, true);
  f.sound(620, 1020, true, false);
  f.sound(1040, 1040, false, true);
  f.sound(1060, 1260, true, true);
  f.sound(1280, 1600, false, true);
  assert.deepEqual(f.playback, [false]);
  f.sound(1620, 1900, false, false);
  assert.deepEqual(f.playback, [false, true]);
});

test('音響サンプルが途切れた時間を旧音声が静まった時間に含めない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 600, true, true);
  f.sound(620, 640, true, false);
  f.sound(920, 940, false, true);
  assert.deepEqual(f.playback, [false]);
});

test('音響計測がないときは顧客字幕が先着しても同時発話を検出し、古い字幕で再度止めない', () => {
  const f = fixture();
  f.gate.transcript(true, 1000, 1350, 1400);
  f.gate.transcript(false, 850, 1150, 1490);
  assert.deepEqual(f.playback, [false]);
  f.gate.tick(3100);
  f.gate.transcript(true, 1000, 1350, 3110);
  f.gate.transcript(false, 800, 1000, 3120);
  assert.deepEqual(f.playback, [false, true]);
  assert.equal(f.count(), 1);
});

test('AIに重なった無声子音の後で母音を検出すれば、AIの文節間でもすぐ再生を抑える', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 280, true, true, false);
  assert.deepEqual(f.playback, []);
  f.sound(300, 460, true, false);
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 0);
  f.sound(480, 540, false, false);
  f.sound(560, 640, true, false);
  assert.equal(f.count(), 1);
});

test('相づち相当の180msの声では説明の再生を途切れさせない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 380, true, true);
  f.sound(400, 780, false, true);
  assert.deepEqual(f.playback, []);
  assert.equal(f.count(), 0);
});

test('MaAIがAIの発話継続を予測する間は短い相づちで再生を止めない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.gate.prediction({at:200, user:0.2, assistant:0.8});
  f.sound(220, 300, true, true);
  f.gate.prediction({at:300, user:0.2, assistant:0.8});
  f.sound(320, 380, true, true);
  f.sound(400, 780, false, true);
  assert.deepEqual(f.playback, []);
  assert.equal(f.count(), 0);
});

test('継続予測があっても相手が話し続ける場合は切り替える', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  for (const start of [220, 300, 380, 460, 540, 620]) {
    f.gate.prediction({at:start, user:0.2, assistant:0.8});
    f.sound(start, start + 60, true, true);
  }
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('古いMaAI予測は相槌・割り込みの判定に使わない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.gate.prediction({at:60, user:0.2, assistant:0.8});
  f.sound(220, 440, true, true);
  assert.deepEqual(f.playback, [false]);
});

test('字幕の「はい」は無視し、分割して届いた費用の質問で発言を譲る', () => {
  const f = fixture();
  f.gate.transcript(false, 800, 1500, 1550, '詳しい特徴を説明します');
  f.gate.transcript(true, 1000, 1140, 1570, 'はい、');
  assert.deepEqual(f.playback, []);
  f.gate.transcript(true, 1140, 1330, 1650, 'でも費用は？');
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('「ちょっと待って」が重なれば、MaAIの継続予測に優先して中断する', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.gate.prediction({at:220, user:0.2, assistant:0.8});
  f.sound(220, 320, true, true);
  f.gate.transcript(false, 40, 320, 330, '順番に説明します');
  assert.deepEqual(f.playback, []);
  f.gate.transcript(true, 220, 330, 350, 'ちょっと待って');
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('長く続く無声の環境音を子音の立ち上がりとして扱わない', () => {
  const f = fixture();
  f.sound(0, 400, true, true, false);
  f.sound(420, 440, true, true);
  f.sound(460, 700, true, true, false);
  assert.deepEqual(f.playback, []);
});

test('エコーの予備消音後に静けさが戻れば、新たな割り込みを700ms待たずに受ける', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 440, true, true);
  f.sound(460, 940, false, true);
  assert.deepEqual(f.playback, [false, true]);
  f.sound(960, 1180, true, true);
  assert.deepEqual(f.playback, [false, true, false]);
  f.sound(1200, 1360, true, true);
  assert.equal(f.count(), 1);
});

test('前の説明が一文中の短い間をおいて再開したときは、顧客の音節間で開き直さない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 600, true, true);
  f.sound(620, 800, true, false);
  f.sound(820, 900, false, false);
  f.sound(920, 960, false, true);
  f.sound(980, 1300, true, true);
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('字幕だけでも前の説明と新しい回答に間があり顧客の発言が落ち着けば再生を戻す', () => {
  const f = fixture();
  f.gate.transcript(false, 800, 1200, 1300);
  f.gate.transcript(true, 1050, 1450, 1500);
  f.gate.transcript(true, 1450, 1700, 1780);
  f.gate.transcript(false, 1820, 1960, 2090);
  assert.deepEqual(f.playback, [false]);
  f.gate.tick(2140);
  assert.deepEqual(f.playback, [false, true]);
});

test('字幕のみで再開を待つ間に言い直しが届いたら、旧回答の続きや再送では開かない', () => {
  const f = fixture();
  f.gate.transcript(false, 800, 1200, 1300);
  f.gate.transcript(true, 1050, 1450, 1500);
  f.gate.transcript(false, 1630, 1800, 1770);
  f.gate.transcript(true, 1440, 1770, 1810);
  f.gate.transcript(false, 1790, 2020, 2240);
  f.gate.transcript(false, 1630, 1800, 2300);
  f.gate.tick(2600);
  assert.deepEqual(f.playback, [false]);
  f.gate.tick(3310);
  assert.deepEqual(f.playback, [false, true]);
});

test('入力終了前からのAI字幕や、まとめて遅着したAI字幕は新しい回答の証拠にしない', () => {
  for (const lateBatch of [false, true]) {
    const f = fixture();
    f.gate.transcript(true, 1050, 1700, 1800);
    f.gate.transcript(false, 800, 1200, lateBatch ? 2110 : 1890);
    f.gate.transcript(false, lateBatch ? 1830 : 1640, 1950, 2190);
    f.gate.tick(2470);
    assert.deepEqual(f.playback, [false]);
  }
});

test('質問の語尾と新しい価格回答の冒頭が同じ字幕区間でも、回答を途中で止めない', () => {
  for (const inputFirst of [true,false]) {
    const f = fixture();
    f.gate.transcript(false,17200,17400,19750,'よろしいですか？');
    f.gate.transcript(true,22200,22400,28710,'いくらです');
    const tail=()=>f.gate.transcript(true,22400,22600,28922,'か');
    const first=()=>f.gate.transcript(false,22400,22600,28925,'本体');
    if (inputFirst) {tail();first();} else {first();tail();}
    f.gate.transcript(false,22600,22800,29125,'価格は');
    assert.deepEqual(f.playback,[]);
    assert.equal(f.count(),0);
  }
});

test('一つ目の字幕区間を越えて重なって質問が続けば、従来どおり発言を譲る', () => {
  const f=fixture();
  f.gate.transcript(true,2000,2200,2600,'はい');
  f.gate.transcript(false,2000,2200,2605,'もう');
  f.gate.transcript(false,2200,2400,2805,'ひとつ');
  f.gate.transcript(true,2200,2400,2810,'、でも費用は？');
  assert.equal(f.count(),1);
});

test('音響が長く重なっても「はい」「ええ」の字幕があればAIの説明を続ける', () => {
  for (const acknowledgment of ['はい', 'ええ']) {
    const f = fixture();
    f.sound(0, 200, false, true);
    f.sound(220, 260, true, true);
    f.gate.transcript(false, 0, 250, 261, '詳しく説明します');
    f.gate.transcript(true, 220, 260, 262, acknowledgment);
    f.sound(280, 740, true, true);
    f.sound(760, 1100, false, true);
    assert.deepEqual(f.playback, [], acknowledgment);
    assert.equal(f.count(), 0);
  }
});

test('相槌から費用の質問や制止に変わった字幕で直ちに中断する', () => {
  for (const continuation of ['でも費用は？', 'ちょっと待って']) {
    const f = fixture();
    f.sound(0, 200, false, true);
    f.sound(220, 260, true, true);
    f.gate.transcript(false, 0, 250, 261, '詳しく');
    f.gate.transcript(true, 220, 260, 262, 'はい、');
    f.sound(280, 520, true, true);
    assert.deepEqual(f.playback, []);
    f.gate.transcript(false, 250, 500, 521, '説明します');
    f.gate.transcript(true, 260, 510, 522, continuation);
    assert.deepEqual(f.playback, [false]);
    assert.equal(f.count(), 1);
  }
});

test('予備消音の後に相槌字幕が届けば中断せず、続く質問の字幕を照合できる', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 460, true, true);
  assert.deepEqual(f.playback, [false]);
  f.gate.transcript(false, 0, 445, 461, '説明します');
  f.gate.transcript(true, 220, 440, 462, 'はい');
  assert.deepEqual(f.playback, [false, true]);
  assert.equal(f.count(), 0);
  f.gate.transcript(true, 440, 455, 468, 'でも費用は？');
  assert.deepEqual(f.playback, [false, true, false]);
  assert.equal(f.count(), 1);
});

test('相槌と次の発話の間に無音があれば、字幕がなくても新しい割り込みを受ける', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 260, true, true);
  f.gate.transcript(false, 0, 250, 261, '説明します');
  f.gate.transcript(true, 220, 260, 262, 'はい');
  f.sound(280, 340, true, true);
  f.sound(360, 560, false, true);
  f.sound(580, 940, true, true);
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('相槌字幕の更新が途絶えても、声が続けば音響から中断できる', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 260, true, true);
  f.gate.transcript(false, 0, 250, 261, '説明します');
  f.gate.transcript(true, 220, 260, 262, 'はい');
  f.sound(280, 740, true, true);
  assert.deepEqual(f.playback, []);
  f.sound(760, 1320, true, true);
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('音響だけの170msの「はい」は字幕が発話末尾の140ms後でも消音しない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 380, true, true);
  f.sound(400, 520, false, true);
  f.gate.transcript(false, 0, 520, 525, 'ご自宅で使うお水で');
  f.gate.transcript(true, 220, 390, 530, 'はい');
  assert.deepEqual(f.playback, []);
});

test('音声が重なった「待ってよ」「止めて」は字幕の時点で止め、引用や否定では止めない', () => {
  for (const [text, interrupts] of [['待ってよ', true], ['止めて', true], ['止めてはいません', false], ['待ってよと言われました', false]]) {
    const f = fixture();
    f.sound(0, 200, false, true);
    f.sound(220, 240, true, true);
    f.gate.transcript(false, 0, 240, 242, '気になっている点は');
    f.gate.transcript(true, 220, 250, 252, text);
    assert.equal(f.count(), Number(interrupts), text);
  }
});

test('遅着した句読点だけを入力・出力いずれの新たな割り込み証拠にもしない', () => {
  for (const userPunctuation of [true, false]) {
    const f = fixture();
    f.gate.transcript(false, 800, 1200, 1250, '気になっている点はありますか');
    if (userPunctuation) {
      f.gate.transcript(true, 1100, 1400, 1450, '？');
    } else {
      f.gate.transcript(true, 1220, 1400, 1450, 'なんか会話が成立しないね');
      f.gate.transcript(false, 1200, 1400, 1460, '？');
    }
    assert.deepEqual(f.playback, []);
  }
});

test('顧客が先に発した「待ってよ」の語尾と新しい返答の先頭が同じ字幕区間でも消音しない', () => {
  const f = fixture();
  f.gate.transcript(true, 1000, 1200, 1600, '待って');
  f.gate.transcript(false, 1200, 1400, 1660, 'はい。');
  f.gate.transcript(true, 1200, 1400, 1670, 'よ');
  assert.deepEqual(f.playback, []);
});

test('割り込み後、顧客の無音を挟んで始まる返答は同時に短いマイクの音漏れがあっても頭から通す', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 680, true, true);
  f.sound(700, 1040, true, false);
  f.sound(1060, 1140, false, false);
  assert.deepEqual(f.playback, [false]);
  f.sound(1160, 1280, true, true);
  assert.deepEqual(f.playback, [false, true]);
  f.sound(1300, 1580, false, true);
  assert.equal(f.count(), 1);
});

test('長い待機を解除したら旧音声の割り込み状態と音響の重なりを持ち越さない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 720, true, true);
  assert.equal(f.count(), 1);
  f.gate.resumeAfterWait();
  assert.equal(f.gate.suppressed, false);
  f.sound(740, 740, true, true);
  f.sound(760, 1080, true, false);
  assert.deepEqual(f.playback, [false, true]);
});

test('質問の語尾が分析窓ひとつだけ旧音声の後に残っても、短い間で始まる返答を通す', () => {
  for (const nextReply of [860, 940]) {
    const f = fixture();
    f.sound(0, 200, false, true);
    f.sound(220, 680, true, true);
    f.sound(700, 740, true, false);
    f.gate.transcript(true, 460, 740, 745, 'でも費用は？');
    f.sound(760, nextReply - 20, false, false);
    assert.deepEqual(f.playback, [false]);
    f.sound(nextReply, nextReply, false, true);
    assert.deepEqual(f.playback, [false, true]);
  }
});

test('消音後「ちょっと」の字幕が届き、促音の間を挟んで「待って」が続いても旧説明を一度開け直さない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 460, true, true);
  assert.deepEqual(f.playback, [false]);
  f.gate.transcript(false, 0, 440, 462, '関心は');
  f.gate.transcript(true, 220, 440, 464, 'ちょっと');
  f.sound(480, 540, true, true);
  f.sound(560, 740, false, true);
  assert.deepEqual(f.playback, [false]);
  f.sound(760, 840, true, true);
  f.gate.transcript(false, 440, 820, 842, 'ありますか');
  f.gate.transcript(true, 380, 820, 844, '待って');
  assert.deepEqual(f.playback, [false]);
  assert.equal(f.count(), 1);
});

test('顧客側の最新字幕が「はい、でも」のまま旧説明の字幕が先に進んでいれば、文中の間で開け直さない', () => {
  const f = fixture();
  f.sound(0, 200, false, true);
  f.sound(220, 680, true, true);
  f.gate.transcript(true, 220, 500, 682, 'はい、でも');
  f.gate.transcript(false, 480, 680, 684, '浄水器のご説明です');
  f.sound(700, 740, true, false);
  f.sound(760, 840, false, false);
  f.sound(860, 960, false, true);
  assert.deepEqual(f.playback, [false]);
});
