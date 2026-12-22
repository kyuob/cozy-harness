using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using Microsoft.Win32;
using static Cozy.Text;

namespace Cozy;

sealed partial class Shell
{
    sealed class Folder
    {
        public string Root{get;set;}="";
        public string? Monitor{get;set;}
        public Day[] History{get;set;}=[];
    }
    static readonly string BoardPath=Path.Combine(Server.Data,"folders.json");
    readonly StackPanel board=new(){Margin=new Thickness(26)};
    readonly DispatcherTimer refresh=new(){Interval=TimeSpan.FromMinutes(5)};
    ScrollViewer dashboard=null!;
    List<Folder> folders=[];
    Folder? current;
    Snapshot? snapshot;
    string section="overview";
    int days=7;
    int scan;
    bool loading;
    bool recording;
    string? scanIssue;
    void SetupBoard(System.Windows.Forms.ContextMenuStrip menu)
    {
        var host=(DockPanel)Content;
        host.Children.Remove(stage);
        var stack=new Grid();
        stack.Children.Add(stage);
        dashboard=Scroll(board);dashboard.Visibility=Visibility.Collapsed;
        stack.Children.Add(dashboard);host.Children.Add(stack);
        tools.Children.Add(ActionButton(Pick("대시보드","Dashboard"),OpenBoard));
        menu.Items.Insert(1,new System.Windows.Forms.ToolStripMenuItem(Pick("대시보드","Dashboard"),null,(_,_)=>OpenBoard()));
        PreviewKeyDown+=(_,e)=>{if(e.Key==Key.D2 && Keyboard.Modifiers==ModifierKeys.Control){OpenBoard();e.Handled=true;}};
        refresh.Tick+=(_,_)=>{
            if(dashboard.IsVisible && !loading && current!=null)RefreshBoard();
            RecordMissingDays();
        };
        Loaded+=(_,_)=>{refresh.Start();RecordMissingDays();};
        Closed+=(_,_)=>refresh.Stop();
        try{
            if(File.Exists(BoardPath))folders=(JsonSerializer.Deserialize<List<Folder>>(File.ReadAllText(BoardPath))??[])
                .Where(f=>f!=null&&!string.IsNullOrEmpty(f.Root)&&f.History!=null).Take(32).ToList();
            foreach(var entry in folders)entry.History=entry.History.Where(day=>day!=null).ToArray();
        } catch(Exception e)when(e is JsonException or IOException or UnauthorizedAccessException){folders=[];}
        current=folders.FirstOrDefault();
    }
    async void RecordMissingDays()
    {
        if(recording||closed)return;
        recording=true;
        try {
            foreach(var entry in folders.ToArray()){
                if(closed)return;
                if(!folders.Contains(entry)||(entry==current && (dashboard.IsVisible||loading))||
                   !Dashboard.NeedsSample(entry.History,DateTime.Today))continue;
                try{
                    var report=entry.Monitor;
                    var data=await Task.Run(()=>Dashboard.Scan(entry.Root,report));
                    if(closed || !folders.Contains(entry) || report!=entry.Monitor ||
                       (entry==current && (dashboard.IsVisible||loading)) ||
                       !Dashboard.NeedsSample(entry.History,data.Totals.Date))continue;
                    var previous=entry.History;
                    entry.History=Dashboard.History(previous,data.Totals);
                    if(!SaveFolders(quiet:true))entry.History=previous;
                }catch(Exception ex)when(ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException
                    or System.Security.SecurityException or System.ComponentModel.Win32Exception){
                    // A disconnected folder must not interrupt the next registered workspace.
                }
            }
        } finally {recording=false;}
    }
    bool SaveFolders(bool quiet=false)
    {
        try{
            Directory.CreateDirectory(Server.Data);
            File.WriteAllText(BoardPath+".new",JsonSerializer.Serialize(folders));File.Move(BoardPath+".new",BoardPath,true);
            return true;
        }catch(Exception e)when(e is IOException or UnauthorizedAccessException){
            if(!quiet)MessageBox.Show(Pick("목록을 저장하지 못했어요.","Unable to save your list."));
            return false;
        }
    }
    void OpenBoard()
    {
        Restore();stage.Visibility=Visibility.Collapsed;dashboard.Visibility=Visibility.Visible;
        refresh.Start();RefreshBoard();
    }
    void AddFolder()
    {
        var dialog=new OpenFolderDialog{Title=Pick("신뢰하는 프로젝트 폴더 선택","Choose a trusted workspace")};
        if(dialog.ShowDialog(this)!=true)return;
        try{
            var fs=new Workspace(dialog.FolderName);
            var folder=folders.Find(x=>x.Root.Equals(fs.Root,StringComparison.OrdinalIgnoreCase));
            if(folder==null){
                if(folders.Count>=32){MessageBox.Show(Pick("최대 32개까지 등록할 수 있어요.","You can register up to 32 folders."));return;}
                folder=new Folder{Root=fs.Root};folders.Add(folder);SaveFolders();
            }
            current=folder;section="overview";RefreshBoard();
        }catch{MessageBox.Show(Pick("접근 가능한 로컬 프로젝트 하위 폴더를 선택하세요.","Choose an accessible local project folder."));}
    }
    void Forget()
    {
        if(current==null || MessageBox.Show(this,Pick("이 폴더의 목록 등록과 활동 기록을 지울까요? 원본 파일은 유지돼요.",
            "Remove this folder and its local history? Your project files will be kept."),Title,MessageBoxButton.YesNo)!=MessageBoxResult.Yes)return;
        folders.Remove(current);current=folders.FirstOrDefault();SaveFolders();RefreshBoard();
    }
    async void RefreshBoard()
    {
        var entry=current;var id=++scan;
        snapshot=null;scanIssue=null;loading=entry!=null;RenderBoard();
        if(entry==null)return;
        try {
            var result=await Task.Run(()=>Dashboard.Scan(entry.Root,entry.Monitor));
            if(closed||id!=scan)return;
            snapshot=result;
            var previous=entry.History;
            entry.History=Dashboard.History(previous,result.Totals);
            if(!SaveFolders())entry.History=previous;
        } catch {if(id==scan)scanIssue=Pick("폴더에 접근할 수 없어요. 위치를 다시 확인해 주세요.","Could not read the folder. Check the location.");}
        finally{if(!closed && id==scan){loading=false;RenderBoard();}}
    }
    void RenderBoard()
    {
        board.Children.Clear();
        var bar=new WrapPanel();
        if(current!=null){
            var locations=new ComboBox{ItemsSource=folders.Select(x=>x.Root).ToArray(),SelectedIndex=folders.IndexOf(current),
                Width=310,Margin=new Thickness(0,4,8,4),VerticalContentAlignment=VerticalAlignment.Center};
            locations.SelectionChanged+=(_,_)=>{if(locations.SelectedIndex>=0&&locations.SelectedIndex<folders.Count){
                current=folders[locations.SelectedIndex];RefreshBoard();}};
            bar.Children.Add(locations);
        }
        bar.Children.Add(ActionButton(Pick("폴더 추가","Add folder"),AddFolder,current==null));
        board.Children.Add(bar);
        if(current==null){
            var first=new StackPanel();
            first.Children.Add(Label(Pick("내 작업공간을 한눈에","Your workspace at a glance"),25));
            first.Children.Add(Label(Pick("신뢰하는 폴더를 선택하면 저장소, 작업 현황과 활동 기록을 볼 수 있어요. 데모에서도 등록한 실제 폴더를 읽어요. 위젯은 나중에 추가해도 돼요.",
                "Choose a trusted folder to see repository status and history. Even in demo mode, this reads the selected folder. Widgets are optional."),15,Muted));
            board.Children.Add(Card(first));return;
        }
        var reload=ActionButton(Pick("새로고침","Refresh"),RefreshBoard);reload.IsEnabled=!loading;bar.Children.Add(reload);
        bar.Children.Add(ActionButton(Pick("목록에서 제거","Remove"),Forget));
        var tabs=new WrapPanel{Margin=new Thickness(0,14,0,10)};
        var custom=snapshot?.Items.Any(x=>x.Section=="custom")==true;
        var groups=new Dictionary<string,string>{
            ["overview"]=Pick("한눈에 보기","Overview"),["work"]=Pick("작업 흐름","Workflow"),["git"]=Pick("저장소","Repositories"),
            ["projects"]=Pick("프로젝트","Projects"),["harness"]=Pick("하네스","Harness"),["services"]=Pick("서비스","Services"),
            ["history"]=Pick("활동 기록","History"),["custom"]=custom?Pick("내 위젯","My widgets"):Pick("위젯 초기 설정","Widget setup")};
        foreach(var (key,name) in groups)tabs.Children.Add(ActionButton(name,()=>{section=key;RenderBoard();dashboard.ScrollToTop();},key==section));
        board.Children.Add(tabs);
        board.Children.Add(Label(groups[section],23));
        if(section=="services"){
            var buttons=Row();
            buttons.Children.Add(ActionButton(Pick("JSON 보고서 연결","Choose JSON report"),()=>{
                var picker=new OpenFileDialog{Filter="JSON (*.json)|*.json"};
                if(picker.ShowDialog(this)==true){current.Monitor=picker.FileName;SaveFolders();RefreshBoard();}
            }));
            if(current.Monitor!=null)buttons.Children.Add(ActionButton(Pick("연결 해제","Disconnect"),()=>{
                current.Monitor=null;SaveFolders();RefreshBoard();
            }));
            board.Children.Add(buttons);
        }
        if(section=="custom")WidgetSetup(board,custom);
        if(snapshot==null){board.Children.Add(Label(scanIssue??Pick("로컬 기록을 읽는 중…","Reading local records…"),15,Muted));return;}
        if(snapshot.Partial)board.Children.Add(Label(Pick("일부 항목을 읽지 못해 확인된 수치만 기록합니다.","Some items were unavailable. Only verified totals are recorded."),14,Peach));
        if(section=="overview"){
            var totals=snapshot.Totals;
            var cards=new WrapPanel();
            foreach(var (name,n) in new[]{(groups["projects"],totals.Projects),(Pick("변경된 저장소","Changed repos"),totals.Changed),
              (Pick("진행 중","Active"),totals.Active),(Pick("완료한 목표","Goals done"),snapshot.DisplayDone)}){
                var col=new StackPanel{Width=132};col.Children.Add(Label(name,14,Muted));col.Children.Add(Label(n?.ToString()??"—",27,Peach));
                var card=Card(col);card.Margin=new Thickness(0,6,9,6);cards.Children.Add(card);
            }
            board.Children.Add(cards);
        }
        if(section=="history"){
            var filters=Row();
            foreach(int period in new[]{7,14,30})filters.Children.Add(ActionButton(period+Pick("일"," days"),()=>{days=period;RenderBoard();},period==days));
            board.Children.Add(filters);
            if(Dashboard.GoalChange(current.History,snapshot.Totals,days) is int delta)
                Line(Pick($"완료한 목표 · {days}일 전 대비",$"Goals done · vs {days}d ago"),delta.ToString("+0;-0;0"));
            if(current.History.Length==0)board.Children.Add(Label(Pick("기록이 저장되면 표시돼요.","Daily samples will appear here.")));
            static string Count(int? n)=>n?.ToString()??"—";
            foreach(var d in current.History.Where(d=>d.Date>DateTime.Today.AddDays(-days)).OrderByDescending(d=>d.Date))
                Line(d.Date.ToString("yyyy-MM-dd"),Pick($"프로젝트 {Count(d.Projects)}   변경 {Count(d.Changed)}   작업 {Count(d.Active)}   완료 {Count(d.Done)}",
                    $"{Count(d.Projects)} projects   {Count(d.Changed)} changed   {Count(d.Active)} active   {Count(d.Done)} done"));
            return;
        }
        var list=snapshot.Items.Where(x=>section=="overview"? x.Section is "custom" or "services" or "work" : x.Section==section).ToList();
        foreach(var item in list)Line(item.Title,item.Value,item.Disk);
        if(list.Count==0&&section!="custom")board.Children.Add(Label(Pick("표시할 항목이 없어요.","No items found."),14,Muted));
    }
    partial void WidgetSetup(StackPanel panel,bool hasWidgets);
    void Line(string name,string detail,DiskLevel disk=DiskLevel.Normal)
    {
        var row=new Grid{Margin=new Thickness(0,2,0,2)};
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1.3,GridUnitType.Star)});
        row.Children.Add(Label(name));
        var color=disk switch {
            DiskLevel.Critical=>System.Windows.Media.Brushes.LightCoral,
            DiskLevel.Low=>System.Windows.Media.Brushes.Orange,
            _=>Peach
        };
        var value=Label(detail,14,color);Grid.SetColumn(value,1);row.Children.Add(value);
        board.Children.Add(new Border{BorderBrush=Panel,BorderThickness=new Thickness(0,0,0,1),Child=row});
    }
}
