import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

void main() => runApp(const AnyVdoApp());

class AnyVdoApp extends StatelessWidget {
  const AnyVdoApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'AnyVDO', debugShowCheckedModeBanner: false,
    theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xff187655)), useMaterial3: true, scaffoldBackgroundColor: const Color(0xfff6f8f5)),
    home: const DownloadPage(),
  );
}

class DownloadPage extends StatefulWidget {
  const DownloadPage({super.key});
  @override
  State<DownloadPage> createState() => _DownloadPageState();
}

class _DownloadPageState extends State<DownloadPage> with WidgetsBindingObserver {
  static const native = MethodChannel('com.anyvdo/downloads');
  final url = TextEditingController();
  Timer? timer;
  Map<String, dynamic>? video;
  List<dynamic> jobs = [];
  String quality = 'best', error = '';
  bool busy = false, polling = false;
  @override
  void initState() {
    super.initState(); WidgetsBinding.instance.addObserver(this);
    unawaited(readShared()); unawaited(refresh());
    timer = Timer.periodic(const Duration(seconds: 1), (_) => unawaited(refresh()));
  }
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) { if (state == AppLifecycleState.resumed) unawaited(readShared()); }
  Future<void> readShared() async {
    try {
      final text = await native.invokeMethod<String>('sharedUrl');
      final match = RegExp(r'https?://[^\s]+').firstMatch(text ?? '');
      if (match != null && mounted) setState(() { url.text = match.group(0)!; video = null; });
    } on PlatformException catch (e) { if (mounted) setState(() => error = e.message ?? 'อ่านลิงก์ไม่สำเร็จ'); }
  }
  Future<void> refresh() async {
    if (polling) return;
    polling = true;
    try { final result = await native.invokeMethod<List<dynamic>>('jobs'); if (mounted) setState(() => jobs = result ?? []); }
    on PlatformException catch (e) { if (mounted) setState(() => error = e.message ?? 'อ่านประวัติไม่สำเร็จ'); }
    finally { polling = false; }
  }
  Future<void> inspect() async {
    setState(() { busy = true; error = ''; video = null; });
    final link = url.text.trim();
    try {
      final result = await native.invokeMapMethod<String, dynamic>('inspect', {'url': link});
      if (mounted && url.text.trim() == link) setState(() { video = result; quality = 'best'; });
    } on PlatformException catch (e) { if (mounted) setState(() => error = e.message ?? 'ตรวจสอบไม่สำเร็จ'); }
    finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> download() async {
    if (video == null) return;
    setState(() { busy = true; error = ''; });
    try {
      await native.invokeMethod('download', {'url': video!['url'], 'title': video!['title'], 'quality': quality});
      if (mounted) setState(() => video = null);
      await refresh();
    } on PlatformException catch (e) { if (mounted) setState(() => error = e.message ?? 'เริ่มดาวน์โหลดไม่สำเร็จ'); }
    finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> cancel(String id) async {
    try { await native.invokeMethod('cancel', {'id': id}); await refresh(); }
    on PlatformException catch (e) { if (mounted) setState(() => error = e.message ?? 'ยกเลิกไม่ได้'); }
  }
  @override
  void dispose() { WidgetsBinding.instance.removeObserver(this); timer?.cancel(); url.dispose(); super.dispose(); }
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('▶ AnyVDO')),
    body: ListView(padding: const EdgeInsets.all(22), children: [
      const Text('วิดีโอที่อยากเก็บ\nพร้อมดูได้ทุกเวลา', style: TextStyle(fontSize: 29, fontWeight: FontWeight.bold)),
      const SizedBox(height: 10),
      const Text('Android source preview · บันทึกลง Movies/AnyVDO\nรองรับวิดีโอสาธารณะตามความสามารถของตัวดึงข้อมูล'),
      const SizedBox(height: 24),
      TextField(controller: url, keyboardType: TextInputType.url, onChanged: (_) => setState(() => video = null), decoration: const InputDecoration(labelText: 'ลิงก์วิดีโอ', border: OutlineInputBorder())),
      const SizedBox(height: 12),
      FilledButton(onPressed: busy || url.text.trim().isEmpty ? null : inspect, child: Text(busy ? 'กำลังทำงาน…' : 'ตรวจสอบลิงก์')),
      if (error.isNotEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 14), child: SelectableText(error, style: TextStyle(color: Theme.of(context).colorScheme.error))),
      if (video != null) Card(child: Padding(padding: const EdgeInsets.all(18), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${video!['title']}', style: const TextStyle(fontWeight: FontWeight.bold)),
        DropdownButton<String>(isExpanded: true, value: quality, items: const [DropdownMenuItem(value:'best',child:Text('สูงสุดที่มี')),DropdownMenuItem(value:'1080',child:Text('ไม่เกิน 1080p')),DropdownMenuItem(value:'720',child:Text('ไม่เกิน 720p')),DropdownMenuItem(value:'480',child:Text('ไม่เกิน 480p'))], onChanged:(value)=>setState(()=>quality=value!)),
        FilledButton(onPressed: busy ? null : download, child: const Text('ดาวน์โหลด ↓')),
      ]))),
      const SizedBox(height: 24), const Text('คิวและประวัติ', style: TextStyle(fontSize:20,fontWeight:FontWeight.bold)),
      if (jobs.isEmpty) const Padding(padding: EdgeInsets.all(20), child: Text('ยังไม่มีรายการดาวน์โหลด')),
      ...jobs.map((entry) {
        final job = Map<String,dynamic>.from(entry as Map);
        final active = ['queued','downloading'].contains(job['status']);
        final progress = (job['percent'] as num?)?.toDouble() ?? 0;
        return Card(child: Padding(padding:const EdgeInsets.all(15), child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Text('${job['title']}',style:const TextStyle(fontWeight:FontWeight.w600)),
          Text('${job['phase'] ?? job['status']}'),
          if (active) LinearProgressIndicator(value:progress > 0 ? (progress / 100).clamp(0.0, 1.0).toDouble() : null),
          if (job['error'] != null) SelectableText('${job['error']}'),
          if (active) TextButton(onPressed:()=>cancel('${job['id']}'),child:const Text('ยกเลิก')),
          if (job['status']=='completed') const Text('บันทึกแล้ว เปิดดูได้จากแกลเลอรี'),
        ])));
      }),
    ]),
  );
}
