do $$ declare a uuid; t uuid; begin
select id into a from auth.users where email='an@example.test';
insert into notes(user_id,title,body_md,tags,state,pinned,search_text) values
(a,'Dự án Sao Mai','Chuẩn bị nội dung cho buổi demo. Đã chốt dùng mẫu màu xanh.',array['Sao Mai','Thiết kế'],'library',true,'du an sao mai chuan bi noi dung cho buoi demo. da chot dung mau mau xanh. sao mai thiet ke'),
(a,'Ý tưởng cho tuần mới','Sắp xếp một buổi chia sẻ về cách nhóm mình làm việc.',array['Ý tưởng'],'inbox',false,'y tuong cho tuan moi sap xep mot buoi chia se ve cach nhom minh lam viec. y tuong');
insert into tasks(user_id,title,duration_min,due_at,priority,note_id) values(a,'Chuẩn bị slide',60,'2027-03-15 12:00+07',1,(select id from notes where title='Dự án Sao Mai' and user_id=a)),(a,'Tổng hợp phản hồi khách hàng',30,'2027-03-15 17:30+07',2,null),(a,'Đọc tài liệu nghiên cứu',45,null,3,null);
insert into tasks(user_id,title,duration_min,priority) values(a,'Phác thảo giao diện mới',45,2) returning id into t;
insert into calendar_entries(user_id,kind,title,starts_at,ends_at,task_id) values
(a,'event','Họp nhóm đầu tuần','2027-03-15 09:00+07','2027-03-15 10:00+07',null),
(a,'event','Demo dự án Sao Mai','2027-03-15 14:00+07','2027-03-15 15:00+07',null),
(a,'block','Phác thảo giao diện mới','2027-03-15 15:30+07','2027-03-15 16:15+07',t);
update calendar_entries set note_id=(select id from notes where title='Dự án Sao Mai' and user_id=a) where title='Demo dự án Sao Mai' and user_id=a;
-- The second workspace starts at the beginning of the photo walkthrough.
insert into calendar_entries(user_id,kind,title,starts_at,ends_at)
select id,'event','Họp nhóm','2027-03-15 09:00+07','2027-03-15 10:00+07' from auth.users where email='binh@example.test';
end $$;
