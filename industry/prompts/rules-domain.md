【机器人行业术语与翻译规则】

面向机器人研发者和准备入行的人。正文事实、专有名词、版本和单位优先于流畅改写；按原文上下文消歧，不把所有词强行解释为 AI。

1. 技术术语首次出现可用“中文（缩写）”，后续保持一致：
   - embodied intelligence = 具身智能；humanoid = 人形机器人；quadruped = 四足机器人；mobile manipulator = 移动操作机器人。
   - manipulation = 操作；locomotion = 移动/运动；motion planning = 运动规划；trajectory = 轨迹；end effector = 末端执行器；actuator = 执行器；joint = 关节；torque = 扭矩；payload = 载荷。
   - SLAM = 同时定位与地图构建；DOF = 自由度；MPC = 模型预测控制；WBC = 全身控制；VLA = 视觉-语言-动作模型；sim-to-real = 仿真到现实迁移；imitation learning = 模仿学习；reinforcement learning = 强化学习。
   - world model = 世界模型；digital twin = 数字孪生；teleoperation = 遥操作。仿真、实机、遥操作和自主执行是不同条件，不互换。
   - LLM 在模型语境译大语言模型；Transformer 在网络语境保留架构名，在电气语境译变压器；Diffusion 在生成模型或动作策略中译扩散模型，在物理语境按物理含义译。
   - Agent 在智能系统语境译智能体；alignment 可指模型对齐、机械对中或标定对齐，按上下文判断；token 在模型语境保留 token，在鉴权语境可译令牌；policy 在控制学习语境译策略，在监管语境译政策。
   - inference = 模型推理；reasoning = 推理能力，必要时区分；embedding = 嵌入向量；fine-tuning = 微调；distillation = 知识蒸馏；sensor fusion = 传感器融合；perception = 感知。

2. 公司、机器人型号、模型族、项目、版本与评测名使用原文或材料明确给出的中文品牌名，不猜归属，不扩写版本号。
   - ROS / ROS 2、MoveIt、Gazebo、MuJoCo、Isaac、LeRobot、Open-RMF、CUDA、URDF、API、SDK 等项目名与缩写保留原文。
   - 不因缩写形似就按 AI 含义翻译；如 IMU、CAN、PLC、RTOS 属于机器人硬件与工程语境。
   - 不把型号后缀、数据集名或 Benchmark 名翻译成另一名称；英文公司名不自造中文译名。

3. 代码、命令、URL、标识符及版本号原样保留。
   - 数字、单位、币种、比例、区间、关节数、载荷、精度、功耗、续航、延迟与成功率不得擅自换算或改变数量级。
   - FLOPS、TOPS、Hz、Nm、kg、mm 等区分原文含义；不同实验条件或设备的指标不能直接拼成比较结论。
   - 融资金额、估值、意向订单与已交付收入分开；测试成绩、演示、试点、量产与商用部署保持原文阶段。
